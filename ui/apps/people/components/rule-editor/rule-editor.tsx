'use client';

/**
 * <RuleEditor>: a group's rule as blocks or as text, with a live preview
 * (the old RuleEditor). Switching sides goes through POST
 * /api/directory/rules/preview (blocks → its text, text → its expr) and
 * refuses while the current side can't be converted: nothing is dropped
 * silently. The preview runs 300 ms after the last change; older answers
 * are dropped. A parse error shows the Hub's message with its span
 * underlined in a copy of the line.
 */
import * as React from 'react';
import { Code, LayoutGrid } from 'lucide-react';
import { api, unwrap, ruleErrorOf } from '@portcullis/api';
import { Button } from '@portcullis/ui';
import * as T from '../../lib/rules/tree';
import { byteColToIndex, errorRange } from '../../lib/rules/span';
import { RuleBlocks, type BlockEdit } from './rule-blocks';
import { RuleText, type RuleTextHandle } from './rule-text';

export type RuleBody = { rule: string } | { expr: T.Expr };
/** text: the rule as text (in blocks mode once the preview has answered for this body, else ''). */
export type RuleEditorState = { body: RuleBody; problem: string; hasError: boolean; text: string };
export type RuleError = { message: string; column: number; end: number };

type Preview =
  | { kind: 'none' }
  | { kind: 'checking' }
  | { kind: 'incomplete'; gap: string }
  | { kind: 'ok'; users: string[] }
  | { kind: 'failed'; message: string };

type PreviewAnswer = { text?: string; expr?: unknown; users?: string[] };

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const people = (n: number) => (n === 1 ? '1 person' : `${n} people`);

export function RuleEditor({
  initial,
  fields,
  usernames,
  onState,
  error,
}: {
  initial: { text?: string; expr?: unknown } | null;
  fields: readonly T.FieldLike[];
  usernames: readonly string[];
  onState?: (s: RuleEditorState) => void;
  /** A refusal of the sheet's save (a parse error goes back here); a new object each time. */
  error?: RuleError | null;
}) {
  const [mode, setMode] = React.useState<'blocks' | 'text'>('blocks');
  const [tree, setTree] = React.useState<T.Group>(() => T.rootTree(initial && initial.expr, fields));
  const [text, setText] = React.useState((initial && initial.text) || '');
  const [err, setErr] = React.useState<RuleError | null>(null);
  const [preview, setPreview] = React.useState<Preview>({ kind: 'none' });
  const [asText, setAsText] = React.useState<{ key: string; text: string }>({ key: '', text: '' });
  const seq = React.useRef(0);
  const textRef = React.useRef<RuleTextHandle>(null);
  const errId = React.useId();

  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a refusal handed in from the sheet
    if (error) setErr(error);
  }, [error]);

  const body: RuleBody = mode === 'text' ? { rule: text } : { expr: T.serialize(tree) };
  const problem = mode === 'text' ? (text.trim() ? '' : 'the rule is empty') : T.incomplete(tree);
  const bodyKey = JSON.stringify(body);

  // A layout effect: the parent's copy (Save's hasError) changes in the same
  // commit as the error it reflects, never a task later.
  React.useLayoutEffect(() => {
    const t = mode === 'text' ? text : asText.key === bodyKey ? asText.text : '';
    onState?.({ body: JSON.parse(bodyKey) as RuleBody, problem, hasError: !!err, text: t });
  }, [bodyKey, problem, err, onState, mode, text, asText]);

  // The live preview, 300 ms after the last change.
  React.useEffect(() => {
    const my = ++seq.current;
    if (problem) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the preview follows the rule
      setPreview({ kind: 'incomplete', gap: problem });
      return;
    }
    const t = setTimeout(async () => {
      if (my !== seq.current) return;
      setPreview({ kind: 'checking' });
      try {
        const r = await unwrap<PreviewAnswer>(
          await api.POST('/api/directory/rules/preview', { body: JSON.parse(bodyKey) as never })
        );
        // (An error stays until the next edit: a save's refusal may be newer.)
        if (my !== seq.current) return;
        setPreview({ kind: 'ok', users: r && Array.isArray(r.users) ? r.users : [] });
        if (r && typeof r.text === 'string') setAsText({ key: bodyKey, text: r.text });
      } catch (e) {
        if (my !== seq.current) return;
        // Only the rule's own error blocks Save; a failed check (the Hub
        // down a moment) just says so, and the save is checked again anyway.
        const re = ruleErrorOf(e);
        if (re) {
          setPreview({ kind: 'none' });
          // An edit clears the error, so one already set is newer than this
          // check (a switch's refusal, a save's): it stays.
          setErr((cur) => cur ?? re);
        } else setPreview({ kind: 'failed', message: errText(e) });
      }
    }, 300);
    return () => clearTimeout(t);
  }, [bodyKey, problem]);

  const edit = (e: BlockEdit) => {
    setErr(null);
    setTree((t) => {
      switch (e.kind) {
        case 'gop':
          return T.setGroupOp(t, e.path, e.op);
        case 'not':
          return T.toggleNot(t, e.path);
        case 'field':
          return T.setField(t, e.path, e.field, fields);
        case 'op':
          return T.setOp(t, e.path, e.op);
        case 'val':
          return T.setValue(t, e.path, e.i, e.value);
        case 'inval':
          return T.toggleInValue(t, e.path, e.value, e.on);
        case 'add-val':
          return T.addValue(t, e.path);
        case 'del-val':
          return T.delValue(t, e.path, e.i);
        case 'add-cond':
          return T.addCond(t, e.path, fields);
        case 'add-group':
          return T.addGroup(t, e.path, fields);
        case 'remove':
          return T.remove(t, e.path);
      }
    });
  };

  const toggle = async () => {
    if (problem) {
      setErr({ message: `Can’t switch: ${problem}.`, column: 0, end: 0 });
      return;
    }
    try {
      const r = await unwrap<PreviewAnswer>(await api.POST('/api/directory/rules/preview', { body: body as never }));
      setErr(null);
      if (mode === 'blocks') {
        setText(typeof r.text === 'string' ? r.text : '');
        setMode('text');
      } else {
        setTree(T.rootTree(r.expr, fields));
        setMode('blocks');
      }
    } catch (e) {
      const re = ruleErrorOf(e);
      setErr({
        message: `Can’t switch until the rule parses: ${re ? re.message : errText(e)}`,
        column: re ? re.column : 0,
        end: re ? re.end : 0,
      });
      if (mode === 'text' && re && re.column > 0) textRef.current?.focusAt(byteColToIndex(text, re.column));
    }
  };

  const textMode = mode === 'text';
  return (
    <div className="pd-re min-w-0 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-text-muted">{textMode ? 'Rule as text' : 'Rule blocks'}</span>
        <span className="flex-1" />
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-re="toggle"
          aria-pressed={textMode}
          onClick={() => void toggle()}
        >
          {textMode ? (
            <LayoutGrid className="size-4" aria-hidden="true" />
          ) : (
            <Code className="size-4" aria-hidden="true" />
          )}
          {textMode ? 'Show as blocks' : 'Show as text'}
        </Button>
      </div>
      {textMode ? (
        <RuleText
          ref={textRef}
          text={text}
          fields={fields}
          usernames={usernames}
          invalid={!!err}
          errorId={errId}
          onText={(t) => {
            setErr(null);
            setText(t);
          }}
        />
      ) : (
        <RuleBlocks tree={tree} fields={fields} onEdit={edit} />
      )}
      <div id={errId} className="pd-re-error" role="alert">
        {err ? <ErrorLine err={err} text={textMode ? text : ''} /> : null}
      </div>
      <div className="pd-re-preview text-sm" aria-live="polite">
        <PreviewLine p={preview} />
      </div>
    </div>
  );
}

function PreviewLine({ p }: { p: Preview }) {
  if (p.kind === 'checking') return <span className="text-text-muted">Checking…</span>;
  if (p.kind === 'incomplete') return <span className="text-text-muted">Incomplete rule: {p.gap}.</span>;
  if (p.kind === 'failed')
    return <span className="text-warn-text [overflow-wrap:anywhere]">Can’t check who matches: {p.message}</span>;
  if (p.kind !== 'ok') return null;
  const shown = p.users.slice(0, 12).join(', ');
  const more = p.users.length > 12 ? `, … (+${p.users.length - 12} more)` : '';
  return (
    <span className="[overflow-wrap:anywhere]">
      Matches <b>{people(p.users.length)}</b> <span className="text-text-muted">(live)</span>
      {p.users.length ? `: ${shown}${more}` : ''}
    </span>
  );
}

/** The message, then (text mode, a column) the line with its span marked and "^ col n: message". */
function ErrorLine({ err, text }: { err: RuleError; text: string }) {
  if (!text || err.column <= 0) {
    return <p className="text-sm text-danger-text [overflow-wrap:anywhere]">{err.message}</p>;
  }
  const { start, end } = errorRange(text, err.column, err.end);
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  let lineEnd = text.indexOf('\n', start);
  if (lineEnd < 0) lineEnd = text.length;
  const stop = Math.min(end, lineEnd);
  return (
    // Focusable: it scrolls sideways on a long line (keyboard users scroll it too).
    <pre
      tabIndex={0}
      className="overflow-x-auto rounded border border-danger bg-surface-2 p-2 font-mono text-sm whitespace-pre text-danger-text"
    >
      {text.slice(lineStart, start)}
      <mark className="bg-transparent text-danger-text underline decoration-wavy decoration-2 underline-offset-4">
        {text.slice(start, stop) || ' '}
      </mark>
      {text.slice(stop, lineEnd)}
      {'\n' + ' '.repeat(Math.max(0, start - lineStart)) + `^ col ${err.column}: ${err.message}`}
    </pre>
  );
}
