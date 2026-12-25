'use client';

/**
 * <RuleTree rule marks onEdit>: the template editor's rule as a tree of
 * groups and chips (the old groupHtml / leafHtml / editTree,
 * web/signin.js; the mockup's editor sheet). The rule only ever changes
 * through editRule: an accepted edit is handed to onEdit(rule), a refused
 * one shows next to that group's add controls and changes nothing.
 *
 * - A group: <div role="group" data-signin-node data-depth data-path
 *   data-op> (data-signin-tree on the top one) with "Require", the op
 *   select (data-signin-action="op": "all of" / "any of"), its score
 *   (data-signin-gscore, "—" without one), its reason (data-signin-why)
 *   and, below level 1, "Remove this group" (data-signin-action="remove");
 *   then its items (data-signin-items) and the add row: "+ method"
 *   (data-signin-action="add-method", the Methods and Families option
 *   groups) and "+ group" (data-signin-action="add-group", only below
 *   MAX_LEVEL), or for a full group "8 items: the most a group holds"
 *   (data-signin-full); a refusal in data-signin-gnote (role="alert").
 * - A leaf: a chip (data-signin-node data-leaf data-depth data-path) with
 *   its label, the reason after a "·" (data-signin-why) and "Remove
 *   <label>".
 * - Greyed out (marks: why or inside): a dashed chip or group
 *   (data-greyed) with its reason in words, never colour alone, and under
 *   a greyed-out group its line (data-signin-gline): "Greyed out:
 *   Authenticator app is off, so this group can't be met and doesn't
 *   count.". A code-only group (data-code-only) has an amber frame and
 *   the preview's problem as its line.
 * - The focus after an edit goes where the old editor put it: the op
 *   select after op; the group's "+ method" after add-method (its op
 *   select once it's full) and after removing one of its parts; the new
 *   group's "+ method" after add-group.
 *
 * Every label and reason is a text node.
 */
import * as React from 'react';
import { AlertTriangle, X } from 'lucide-react';
import type { RuleNode } from '@portcullis/api';
import { Button, cn } from '@portcullis/ui';
import { FAMILIES, METHODS, leafLabel, num } from '../../../lib/hub-settings/signin/model';
import {
  MAX_ITEMS,
  MAX_LEVEL,
  editRule,
  pathKey,
  topGroup,
  type Group,
  type Mark,
  type Op,
  type Path,
  type RuleEdit,
} from '../../../lib/hub-settings/signin/rule';

export interface RuleTreeProps {
  rule: RuleNode;
  /** marksFor(rule, preview): each node's mark, keyed by pathKey. */
  marks: Map<string, Mark>;
  /** An accepted edit's rule (editRule's). */
  onEdit: (rule: Group) => void;
}

type Ctl = 'add' | 'op';

interface Ctx {
  marks: Map<string, Mark>;
  notes: Readonly<Record<string, string>>;
  edit: (e: RuleEdit, focus: [string, Ctl][]) => void;
  reg: (key: string, ctl: Ctl) => (el: HTMLElement | null) => void;
}

const greyed = (m: Mark) => !m.codeOnly && !!(m.why || m.inside);

/** The labels of the leaves under group (any depth) that are greyed out with a reason of their own. */
function offLeaves(g: Group, path: Path, marks: Map<string, Mark>): string[] {
  const out: string[] = [];
  (g.items || []).forEach((it, i) => {
    const p = path.concat(i);
    if (typeof it === 'string') {
      const m = marks.get(pathKey(p)) || {};
      if (m.why && !m.codeOnly && !out.includes(leafLabel(it))) out.push(leafLabel(it));
    } else out.push(...offLeaves(it, p, marks).filter((l) => !out.includes(l)));
  });
  return out;
}

/** A greyed-out group's line. */
export function greyedLine(names: string[]): string {
  if (!names.length) return "Greyed out: this group can't be met and doesn't count.";
  return 'Greyed out: ' + names.join(', ') + (names.length === 1 ? ' is' : ' are') + " off, so this group can't be met and doesn't count.";
}

function Leaf({ leaf, path, level, ctx }: { leaf: string; path: Path; level: number; ctx: Ctx }) {
  const m = ctx.marks.get(pathKey(path)) || {};
  const label = leafLabel(leaf);
  const grey = greyed(m);
  return (
    <span
      data-signin-node=""
      data-depth={String(level)}
      data-path={pathKey(path)}
      data-leaf={leaf}
      {...(grey ? { 'data-greyed': '' } : {})}
      className={cn(
        'inline-flex max-w-full items-center gap-1 rounded-full border py-0.5 pl-2.5 pr-0.5 text-sm',
        grey ? 'border-dashed border-text-muted text-text-muted' : 'border-border bg-surface-2 text-text'
      )}
    >
      <span className="min-w-0 break-words">{label}</span>
      <span data-signin-why="" className="text-xs text-text-muted">
        {m.why && !m.codeOnly ? '· ' + m.why : ''}
      </span>
      <button
        type="button"
        data-signin-action="remove"
        aria-label={'Remove ' + label}
        onClick={() => ctx.edit({ kind: 'remove', path }, [[pathKey(path.slice(0, -1)), 'add']])}
        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-text-muted hover:bg-surface hover:text-text focus:outline-none focus-visible:ring-2 focus-visible:ring-focus"
      >
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </span>
  );
}

function AddMethod({ path, ctx }: { path: Path; ctx: Ctx }) {
  const k = pathKey(path);
  return (
    <select
      ref={ctx.reg(k, 'add')}
      value=""
      data-signin-action="add-method"
      aria-label="Add a method"
      onChange={(e) => {
        const leaf = e.target.value;
        if (leaf) ctx.edit({ kind: 'add-leaf', path, leaf }, [[k, 'add'], [k, 'op']]);
      }}
      className="h-9 rounded-md border border-border bg-surface px-2 text-sm text-text"
    >
      <option value="">+ method</option>
      <optgroup label="Methods">
        {METHODS.map(([id, l]) => (
          <option key={id} value={id}>
            {l}
          </option>
        ))}
      </optgroup>
      <optgroup label="Families">
        {FAMILIES.map(([id, l]) => (
          <option key={id} value={id}>
            {l}
          </option>
        ))}
      </optgroup>
    </select>
  );
}

function GroupNode({ g, path, level, ctx }: { g: Group; path: Path; level: number; ctx: Ctx }) {
  const k = pathKey(path);
  const m = ctx.marks.get(k) || {};
  const op: Op = g.op === 'all' ? 'all' : 'any';
  const items = g.items || [];
  const full = items.length >= MAX_ITEMS;
  const grey = greyed(m);
  const line = m.codeOnly ? m.why || '' : m.why ? greyedLine(offLeaves(g, path, ctx.marks)) : '';
  return (
    <div
      role="group"
      aria-label={level === 1 ? 'Rule' : `Group at level ${level}`}
      data-signin-node=""
      data-depth={String(level)}
      data-path={k}
      data-op={op}
      {...(level === 1 ? { 'data-signin-tree': '' } : {})}
      {...(grey ? { 'data-greyed': '' } : {})}
      {...(m.codeOnly ? { 'data-code-only': '' } : {})}
      className={cn(
        'min-w-0 space-y-2 rounded-md border p-2',
        m.codeOnly ? 'border-warn bg-warn/5' : grey ? 'border-dashed border-text-muted opacity-80' : 'border-border',
        level > 1 && !m.codeOnly && !grey && 'bg-surface-2/40'
      )}
    >
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span>Require</span>
        <select
          ref={ctx.reg(k, 'op')}
          value={op}
          data-signin-action="op"
          aria-label="all of or any of"
          onChange={(e) => ctx.edit({ kind: 'op', path, op: e.target.value as Op }, [[k, 'op']])}
          className="h-9 rounded-md border border-border bg-surface px-2 text-sm text-text"
        >
          <option value="all">all of</option>
          <option value="any">any of</option>
        </select>
        <span data-signin-why="" className="text-xs text-text-muted">
          {m.why && !m.codeOnly ? '· ' + m.why : ''}
        </span>
        <span className="ml-auto inline-flex items-center gap-2">
          <span className="sr-only">Score of this group: </span>
          <span data-signin-gscore="" className="tabular-nums text-text-muted">
            {m.tenths !== undefined ? num(m.tenths) : '—'}
          </span>
          {level > 1 ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="w-9 px-0"
              data-signin-action="remove"
              aria-label="Remove this group"
              onClick={() => ctx.edit({ kind: 'remove', path }, [[pathKey(path.slice(0, -1)), 'add']])}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>
          ) : null}
        </span>
      </div>
      <div data-signin-items="" className="flex flex-wrap items-start gap-2">
        {items.map((it, i) =>
          typeof it === 'string' ? (
            <Leaf key={i + ':' + it} leaf={it} path={path.concat(i)} level={level + 1} ctx={ctx} />
          ) : (
            <div key={i} className="basis-full">
              <GroupNode g={it} path={path.concat(i)} level={level + 1} ctx={ctx} />
            </div>
          )
        )}
      </div>
      {line ? (
        <p data-signin-gline="" className={cn('flex items-start gap-1 text-xs', m.codeOnly ? 'text-warn-text' : 'text-text-muted')}>
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{line}</span>
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {full ? (
          <span data-signin-full="" className="text-xs text-text-muted">
            {MAX_ITEMS} items: the most a group holds
          </span>
        ) : (
          <>
            <AddMethod path={path} ctx={ctx} />
            {level < MAX_LEVEL ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-signin-action="add-group"
                onClick={() => ctx.edit({ kind: 'add-group', path }, [[pathKey(path.concat(items.length)), 'add']])}
              >
                + group
              </Button>
            ) : null}
          </>
        )}
        <span data-signin-gnote="" role="alert" className="text-xs text-danger-text">
          {ctx.notes[k] || ''}
        </span>
      </div>
    </div>
  );
}

export function RuleTree({ rule, marks, onEdit }: RuleTreeProps) {
  const [notes, setNotes] = React.useState<Record<string, string>>({});
  const els = React.useRef(new Map<string, HTMLElement>());
  const focusNext = React.useRef<[string, Ctl][] | null>(null);
  const reg = React.useCallback(
    (key: string, ctl: Ctl) => (el: HTMLElement | null) => {
      const id = key + '|' + ctl;
      if (el) els.current.set(id, el);
      else els.current.delete(id);
    },
    []
  );
  const edit = (e: RuleEdit, focus: [string, Ctl][]) => {
    const res = editRule(rule, e);
    const k = pathKey(e.path);
    if (res.refused) {
      setNotes({ [k]: res.refused });
      return;
    }
    setNotes({});
    focusNext.current = focus;
    onEdit(res.rule);
  };
  // After the new rule is drawn: the focus where the edit asked for it.
  React.useLayoutEffect(() => {
    const want = focusNext.current;
    if (!want) return;
    focusNext.current = null;
    for (const [key, ctl] of want) {
      const el = els.current.get(key + '|' + ctl);
      if (el) {
        el.focus();
        return;
      }
    }
  }, [rule]);
  const ctx: Ctx = { marks, notes, edit, reg };
  return <GroupNode g={topGroup(rule)} path={[]} level={1} ctx={ctx} />;
}
