'use client';

/**
 * <PlanView plan>: an assignment (or undo) plan as the old planHtml drew
 * it, in the Storage mockup's words (gen/storage.py plan_body): the plan's
 * lines (planText: `code` → <Mono>, *em* → <em>, the rest text), its
 * warnings, "The scan was partial: …" when disk.partial, the uses table
 * (App, Setting, Subfolder, Access with an amber "undeclared" badge in
 * words, Change in CHANGE_WORDS; stacked below md), and the downtime line.
 * Server text is text: nothing here is markup.
 */
import * as React from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { AlertTriangle } from 'lucide-react';
import type { AssignPlan, UsePlan } from '@portcullis/api';
import { Badge, DataTable, Mono, cn } from '@portcullis/ui';
import { changeBadge, planText, type TextNode, type Tone } from '../../../lib/hub-settings/storage/model';

export const PARTIAL_NOTE = 'The scan was partial: the counts are at least these.';
export const NO_DOWNTIME = 'No app is stopped.';

const WRAP = '[overflow-wrap:anywhere]';

const VARIANT: Record<Tone, 'success' | 'danger' | 'warn' | 'info' | 'secondary'> = {
  success: 'success',
  danger: 'danger',
  warn: 'warn',
  info: 'info',
  neutral: 'secondary',
};

/** Text nodes as React nodes: strings as text, code as <Mono>, em as <em>. */
export function TextNodes({ nodes }: { nodes: readonly TextNode[] }) {
  return (
    <>
      {nodes.map((n, i) =>
        typeof n === 'string' ? (
          <React.Fragment key={i}>{n}</React.Fragment>
        ) : 'code' in n ? (
          <Mono key={i}>{n.code}</Mono>
        ) : (
          <em key={i}>{n.em}</em>
        )
      )}
    </>
  );
}

/** A list of warnings, each its own line with a word-free icon (the text says it). */
export function Warnings({ items }: { items?: readonly string[] | null }) {
  if (!items || !items.length) return null;
  return (
    <ul className="space-y-1 text-sm text-warn-text">
      {items.map((w, i) => (
        <li key={i} className={cn('flex items-start gap-1.5', WRAP)}>
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0">
            <TextNodes nodes={planText(w)} />
          </span>
        </li>
      ))}
    </ul>
  );
}

const columns: ColumnDef<UsePlan>[] = [
  { id: 'app', header: 'App', cell: ({ row: { original: u } }) => <Mono className={WRAP}>{u.instance}</Mono> },
  { id: 'setting', header: 'Setting', cell: ({ row: { original: u } }) => <span className={WRAP}>{u.label || u.key}</span> },
  {
    id: 'subfolder',
    header: 'Subfolder',
    cell: ({ row: { original: u } }) => (u.subpath ? <Mono className={WRAP}>{u.subpath}</Mono> : <span>—</span>),
  },
  {
    id: 'access',
    header: 'Access',
    cell: ({ row: { original: u } }) => (
      <span className="whitespace-nowrap">
        {u.read_only ? 'read-only' : 'read/write'}
        {u.declared ? null : (
          <>
            {' '}
            <Badge variant="warn" className="align-middle">
              undeclared
            </Badge>
          </>
        )}
      </span>
    ),
  },
  {
    id: 'change',
    header: 'Change',
    cell: ({ row: { original: u } }) => {
      const b = changeBadge(u.change);
      return (
        <Badge variant={VARIANT[b.tone]} className="align-middle">
          {b.word}
        </Badge>
      );
    },
  },
];

export function PlanView({ plan }: { plan: Pick<AssignPlan, 'lines' | 'warnings' | 'disk' | 'uses' | 'restarts' | 'downtime'> }) {
  const uses = plan.uses || [];
  const restarts = plan.restarts || [];
  return (
    <div className="flex min-w-0 flex-col gap-3 text-sm">
      {(plan.lines || []).length ? (
        <ul className="list-disc space-y-1 pl-5">
          {plan.lines.map((l, i) => (
            <li key={i} className={WRAP}>
              <TextNodes nodes={planText(l)} />
            </li>
          ))}
        </ul>
      ) : null}
      <Warnings items={plan.warnings} />
      {plan.disk && plan.disk.partial ? (
        <p className="flex items-start gap-1.5 text-warn-text">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{PARTIAL_NOTE}</span>
        </p>
      ) : null}
      {uses.length ? (
        <DataTable columns={columns} data={uses} rowProps={(u) => ({ 'data-fd-plan-use': u.instance + '/' + u.key })} />
      ) : null}
      <p data-fd-downtime="" className={WRAP}>
        {restarts.length ? (
          <>
            <b>Downtime:</b>{' '}
            {restarts.map((r, i) => (
              <React.Fragment key={r + i}>
                {i ? ', ' : ''}
                <Mono>{r}</Mono>
              </React.Fragment>
            ))}{' '}
            stopped for {plan.downtime || 'a moment'}, then started.
          </>
        ) : (
          NO_DOWNTIME
        )}
      </p>
    </div>
  );
}
