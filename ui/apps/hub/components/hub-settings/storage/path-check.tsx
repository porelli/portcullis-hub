'use client';

/**
 * <PathCheck value onChange server roots? readOnly? error?> (was
 * web/folders.js checkPath, checkLine and createAsk; Storage mockup,
 * edit_body): the sheet's Host path field (#fd-path), its Check path
 * (data-fd-check), the bind-roots hint and the result slot
 * (data-fd-check-result).
 *
 * - Check path POSTs /api/folders/check {path, create: false, server}; an
 *   empty path says "Enter a host path first." and sends nothing. It is a
 *   POST, which the Hub refuses while impersonating (R36): Check path,
 *   Create it, the ask's Cancel (it checks again) and Create are writes,
 *   off with READ_ONLY_REASON, and nothing is sent.
 * - The answer: its summary (data-fd-summary) as an ok note (it exists and
 *   has no problem) or a warn one, the "created" and "partial" badges in
 *   words, then each problem as text. A missing directory offers Create it
 *   (data-fd-create in data-fd-create-ask), whose click replaces the row
 *   with the ask, Cancel (data-fd-create-cancel: checks again, create
 *   false) and Create (data-fd-create-go, a write: checks with create
 *   true).
 * - Editing the path, or another server, clears the result; an answer to
 *   an older check is ignored.
 * - A refusal shows in the slot (role="alert"). Server text is text.
 */
import * as React from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { api, unwrap, type PathCheck as PathCheckAnswer } from '@portcullis/api';
import { Badge, Button, Input, Label, Mono, cn, useCanWrite } from '@portcullis/ui';
import { CREATE_ASK } from '../../../lib/hub-settings/storage/model';
import { refusalOf } from '../../../lib/hub-settings/refusal';

export const EMPTY_PATH = 'Enter a host path first.';
export const NO_ROOTS_HINT = 'Under one of the Hub’s bind roots (HUB_OVERRIDE_BIND_ROOTS).';

type State =
  | { s: 'idle' }
  | { s: 'busy'; create: boolean }
  | { s: 'empty' }
  | { s: 'error'; text: string }
  | { s: 'done'; pc: PathCheckAnswer; path: string; asking: boolean };

export interface PathCheckProps {
  value: string;
  onChange: (v: string) => void;
  /** The server the path is on ('' = the primary). */
  server: string;
  /** That server's bind roots (none or unknown: the old words). */
  roots?: readonly string[];
  readOnly?: boolean;
  /** A save refusal for the path (its field), under the field. */
  error?: string;
  inputRef?: React.Ref<HTMLInputElement>;
}

function RootsHint({ roots, id }: { roots?: readonly string[]; id: string }) {
  if (!roots || !roots.length) {
    return (
      <p id={id} className="text-xs text-text-muted">
        {NO_ROOTS_HINT}
      </p>
    );
  }
  return (
    <p id={id} className="text-xs text-text-muted [overflow-wrap:anywhere]">
      Under one of the Hub’s bind roots:{' '}
      {roots.map((r, i) => (
        <React.Fragment key={r}>
          {i > 0 ? ', ' : null}
          <Mono>{r}</Mono>
        </React.Fragment>
      ))}
      .
    </p>
  );
}

function Result({
  pc,
  path,
  asking,
  onAsk,
  onCancel,
  onCreate,
}: {
  pc: PathCheckAnswer;
  path: string;
  asking: boolean;
  onAsk: () => void;
  onCancel: () => void;
  onCreate: () => void;
}) {
  const problems = pc.problems || [];
  const ok = pc.exists && !problems.length;
  const Icon = ok ? CheckCircle2 : AlertTriangle;
  return (
    <div className="mt-2 space-y-2">
      <p
        data-fd-summary=""
        data-tone={ok ? 'ok' : 'warn'}
        className={cn(
          'flex flex-wrap items-start gap-2 rounded border px-3 py-2 text-sm [overflow-wrap:anywhere]',
          ok ? 'border-success/40 text-text' : 'border-warn/40 text-warn-text'
        )}
      >
        <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          {pc.summary || (pc.exists ? 'exists' : 'missing')}
          {pc.created ? (
            <>
              {' '}
              <Badge variant="success" className="align-middle">
                created
              </Badge>
            </>
          ) : null}
          {pc.partial ? (
            <>
              {' '}
              <Badge variant="warn" className="align-middle">
                partial
              </Badge>
            </>
          ) : null}
        </span>
      </p>
      {problems.map((p, i) => (
        <p key={i} className="text-sm text-danger-text [overflow-wrap:anywhere]">
          {p}
        </p>
      ))}
      {!pc.exists ? (
        <div data-fd-create-ask="" className="flex flex-wrap items-center gap-2">
          {asking ? (
            <>
              <span className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere]">
                {CREATE_ASK(path).map((n, i) => (typeof n === 'string' ? n : 'code' in n ? <Mono key={i}>{n.code}</Mono> : <em key={i}>{n.em}</em>))}
              </span>
              <Button write type="button" variant="outline" size="sm" data-fd-create-cancel="" onClick={onCancel}>
                Cancel
              </Button>
              <Button write type="button" size="sm" data-fd-create-go="" onClick={onCreate}>
                Create
              </Button>
            </>
          ) : (
            <Button write type="button" variant="outline" size="sm" data-fd-create="" onClick={onAsk}>
              Create it
            </Button>
          )}
        </div>
      ) : null}
    </div>
  );
}

export function PathCheck({ value, onChange, server, roots, readOnly, error, inputRef }: PathCheckProps) {
  const ids = React.useId();
  // The state is for the server it was made on: another server shows none.
  const [held, setHeld] = React.useState<{ server: string; st: State }>({ server, st: { s: 'idle' } });
  const st: State = held.server === server ? held.st : { s: 'idle' };
  const seq = React.useRef(0);
  const canWrite = useCanWrite();

  const check = async (create: boolean) => {
    // Impersonating, the Hub refuses the POST (R36): nothing is sent.
    if (!canWrite) return;
    const path = value.trim();
    const n = ++seq.current;
    const set = (s: State) => {
      if (n === seq.current) setHeld({ server, st: s });
    };
    if (!path) return set({ s: 'empty' });
    set({ s: 'busy', create });
    try {
      set({ s: 'done', pc: await unwrap<PathCheckAnswer>(await api.POST('/api/folders/check', { body: { path, create, server } })), path, asking: false });
    } catch (err) {
      set({ s: 'error', text: refusalOf(err).text });
    }
  };

  const errId = `${ids}-err`;
  const hintId = `${ids}-hint`;
  return (
    <div className="space-y-1">
      <Label htmlFor="fd-path">Host path</Label>
      <div className="flex flex-wrap gap-2">
        <Input
          id="fd-path"
          ref={inputRef}
          className="min-w-[12rem] flex-1 font-mono"
          spellCheck={false}
          autoComplete="off"
          placeholder="/srv/photos"
          value={value}
          readOnly={readOnly}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${hintId} ${errId}` : hintId}
          onChange={(e) => {
            seq.current++;
            setHeld({ server, st: { s: 'idle' } });
            onChange(e.target.value);
          }}
        />
        <Button write type="button" variant="outline" data-fd-check="" disabled={st.s === 'busy'} onClick={() => void check(false)}>
          Check path
        </Button>
      </div>
      <RootsHint roots={roots} id={hintId} />
      {error ? (
        <p id={errId} role="alert" data-fd-err="path" className="text-sm text-danger-text [overflow-wrap:anywhere]">
          {error}
        </p>
      ) : null}
      <div data-fd-check-result="" aria-live="polite">
        {st.s === 'busy' ? <p className="mt-2 text-sm text-text-muted">{st.create ? 'Creating…' : 'Checking…'}</p> : null}
        {st.s === 'empty' ? (
          <p role="alert" className="mt-2 text-sm text-danger-text">
            {EMPTY_PATH}
          </p>
        ) : null}
        {st.s === 'error' ? (
          <p role="alert" className="mt-2 text-sm text-danger-text [overflow-wrap:anywhere]">
            {st.text}
          </p>
        ) : null}
        {st.s === 'done' ? (
          <Result
            pc={st.pc}
            path={st.path}
            asking={st.asking}
            onAsk={() => setHeld({ server, st: { ...st, asking: true } })}
            onCancel={() => void check(false)}
            onCreate={() => void check(true)}
          />
        ) : null}
      </div>
    </div>
  );
}
