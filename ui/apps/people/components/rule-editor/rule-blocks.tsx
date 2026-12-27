'use client';

/**
 * The rule as blocks (the old RuleEditor groupHtml / condHtml / valueHtml):
 * groups with any of / all of, conditions with not, field, comparison and
 * values, each control carrying the old data-re and data-path hooks. Every
 * control is a 44 px target; below md a condition wraps inside its block.
 */
import * as React from 'react';
import { X } from 'lucide-react';
import { Button, cn } from '@portcullis/ui';
import {
  COND_OPS,
  MAX_DEPTH,
  childPath,
  isGroup,
  type Cond,
  type CondOp,
  type FieldLike,
  type Group,
  type Path,
} from '../../lib/rules/tree';
import { SELECT, TOUCH } from '../../lib/classes';

export type BlockEdit =
  | { kind: 'gop'; path: Path; op: 'all' | 'any' }
  | { kind: 'not'; path: Path }
  | { kind: 'field'; path: Path; field: string }
  | { kind: 'op'; path: Path; op: CondOp }
  | { kind: 'val'; path: Path; i: number; value: string }
  | { kind: 'inval'; path: Path; value: string; on: boolean }
  | { kind: 'add-val'; path: Path }
  | { kind: 'del-val'; path: Path; i: number }
  | { kind: 'add-cond'; path: Path }
  | { kind: 'add-group'; path: Path }
  | { kind: 'remove'; path: Path };

type Props = { tree: Group; fields: readonly FieldLike[]; onEdit: (e: BlockEdit) => void };

const INPUT =
  'min-w-0 rounded border border-border bg-surface px-3 text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus';

export function RuleBlocks({ tree, fields, onEdit }: Props) {
  return <GroupBlock g={tree} path="" depth={0} fields={fields} onEdit={onEdit} />;
}

function NotButton({ on, path, onEdit }: { on: boolean; path: Path; onEdit: Props['onEdit'] }) {
  return (
    <Button
      type="button"
      size="sm"
      variant={on ? 'default' : 'outline'}
      data-re="not"
      data-path={path}
      aria-pressed={on}
      title="Negate (NOT)"
      style={TOUCH}
      onClick={() => onEdit({ kind: 'not', path })}
    >
      not
    </Button>
  );
}

function RemoveButton({ path, what, onEdit }: { path: Path; what: string; onEdit: Props['onEdit'] }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      data-re="remove"
      data-path={path}
      aria-label={`Remove this ${what}`}
      style={{ minWidth: 'var(--pc-touch)' }}
      onClick={() => onEdit({ kind: 'remove', path })}
    >
      <X className="size-4" aria-hidden="true" />
    </Button>
  );
}

function GroupBlock({
  g,
  path,
  depth,
  fields,
  onEdit,
}: {
  g: Group;
  path: Path;
  depth: number;
  fields: readonly FieldLike[];
  onEdit: Props['onEdit'];
}) {
  const root = path === '';
  const opId = React.useId();
  return (
    <div
      className={cn(
        'pd-re-group min-w-0 space-y-2 rounded border border-border p-2 md:p-3',
        depth % 2 ? 'bg-surface-2' : 'bg-surface'
      )}
      data-path={path}
      role="group"
      aria-labelledby={opId + '-l'}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <NotButton on={!!g.not} path={path} onEdit={onEdit} />
        <label id={opId + '-l'} htmlFor={opId} className="text-sm">
          {root ? 'Members are people matching' : 'A group matching'}
        </label>
        <select
          id={opId}
          className={SELECT}
          style={TOUCH}
          data-re="gop"
          data-path={path}
          value={g.op}
          onChange={(e) => onEdit({ kind: 'gop', path, op: e.target.value === 'any' ? 'any' : 'all' })}
        >
          <option value="all">all of</option>
          <option value="any">any of</option>
        </select>
        <span className="text-sm text-text-muted">{root ? 'the rule' : 'group'}</span>
        {root ? null : <RemoveButton path={path} what="group" onEdit={onEdit} />}
      </div>
      <div className="min-w-0 space-y-2 md:pl-3">
        {(g.items || []).map((it, i) => {
          const p = childPath(path, i);
          return isGroup(it) ? (
            <GroupBlock key={p} g={it} path={p} depth={depth + 1} fields={fields} onEdit={onEdit} />
          ) : (
            <CondBlock key={p} c={it} path={p} fields={fields} onEdit={onEdit} />
          );
        })}
        {!(g.items || []).length ? <p className="text-sm text-text-muted">No conditions yet.</p> : null}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-re="add-cond"
          data-path={path}
          style={TOUCH}
          onClick={() => onEdit({ kind: 'add-cond', path })}
        >
          + condition
        </Button>
        {depth < MAX_DEPTH ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-re="add-group"
            data-path={path}
            style={TOUCH}
            onClick={() => onEdit({ kind: 'add-group', path })}
          >
            + group
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function CondBlock({
  c,
  path,
  fields,
  onEdit,
}: {
  c: Cond;
  path: Path;
  fields: readonly FieldLike[];
  onEdit: Props['onEdit'];
}) {
  const f = fields.find((x) => x.name === c.field);
  return (
    <div className="pd-re-cond flex min-w-0 flex-wrap items-center gap-2" data-path={path}>
      <NotButton on={!!c.not} path={path} onEdit={onEdit} />
      <select
        className={SELECT}
        style={TOUCH}
        aria-label="Field"
        data-re="field"
        data-path={path}
        value={c.field}
        onChange={(e) => onEdit({ kind: 'field', path, field: e.target.value })}
      >
        {!f ? <option value={c.field}>{c.field ? `${c.field} (unknown field)` : 'choose a field'}</option> : null}
        {fields.map((x) => (
          <option key={x.name} value={x.name}>
            {x.label || x.name}
          </option>
        ))}
      </select>
      <select
        className={SELECT}
        style={TOUCH}
        aria-label="Comparison"
        data-re="op"
        data-path={path}
        value={c.op}
        onChange={(e) => onEdit({ kind: 'op', path, op: e.target.value as CondOp })}
      >
        {COND_OPS.filter((o) => !(o.op === 'reports_to' && f && f.kind !== 'person' && c.op !== 'reports_to')).map(
          (o) => (
            <option key={o.op} value={o.op}>
              {o.label}
            </option>
          )
        )}
      </select>
      <Values c={c} f={f} path={path} onEdit={onEdit} />
      <RemoveButton path={path} what="condition" onEdit={onEdit} />
    </div>
  );
}

function Values({ c, f, path, onEdit }: { c: Cond; f: FieldLike | undefined; path: Path; onEdit: Props['onEdit'] }) {
  if (c.op === 'empty') return null;
  const vals = c.values || [];
  const kind = c.op === 'reports_to' ? 'person' : f ? f.kind : 'text';
  const one = (v: string, i: number) => {
    if (kind === 'list' && f) {
      const opts = [...(f.values || [])];
      if (v && !opts.includes(v)) opts.push(v);
      return (
        <select
          key={i}
          className={SELECT}
          style={TOUCH}
          aria-label="Value"
          data-re="val"
          data-i={i}
          data-path={path}
          value={v}
          onChange={(e) => onEdit({ kind: 'val', path, i, value: e.target.value })}
        >
          <option value="">choose…</option>
          {opts.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      );
    }
    return (
      <input
        key={i}
        type="text"
        className={cn(INPUT, 'w-36')}
        style={TOUCH}
        aria-label="Value"
        data-re="val"
        data-i={i}
        data-path={path}
        autoComplete="off"
        placeholder={kind === 'person' ? 'username' : 'value'}
        {...(kind === 'person' ? { 'data-pick': 'person' } : {})}
        value={v}
        onChange={(e) => onEdit({ kind: 'val', path, i, value: e.target.value })}
      />
    );
  };
  if (c.op !== 'in') return one(vals[0] || '', 0);
  if (kind === 'list' && f) {
    const opts = [...(f.values || [])];
    for (const v of vals) if (v && !opts.includes(v)) opts.push(v);
    return (
      <span className="pd-re-in flex flex-wrap items-center gap-x-3" role="group" aria-label="Values">
        {opts.map((o) => (
          <label key={o} className="inline-flex items-center gap-2 text-sm" style={TOUCH}>
            <input
              type="checkbox"
              className="size-4"
              data-re="inval"
              data-path={path}
              value={o}
              checked={vals.includes(o)}
              onChange={(e) => onEdit({ kind: 'inval', path, value: o, on: e.target.checked })}
            />
            {o}
          </label>
        ))}
      </span>
    );
  }
  const list = vals.length ? vals : [''];
  return (
    <span className="pd-re-in flex min-w-0 flex-wrap items-center gap-2" role="group" aria-label="Values">
      {list.map((v, i) => (
        <React.Fragment key={i}>
          {one(v, i)}
          {list.length > 1 ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-re="del-val"
              data-i={i}
              data-path={path}
              aria-label="Remove value"
              style={{ minWidth: 'var(--pc-touch)', ...TOUCH }}
              onClick={() => onEdit({ kind: 'del-val', path, i })}
            >
              −
            </Button>
          ) : null}
        </React.Fragment>
      ))}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        data-re="add-val"
        data-path={path}
        style={TOUCH}
        onClick={() => onEdit({ kind: 'add-val', path })}
      >
        + value
      </Button>
    </span>
  );
}
