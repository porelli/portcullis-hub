'use client';

/**
 * <AuditTable items filter accessState> (web/directory.js auditEntryRow
 * and auditAccessRow; Audit mockup notes 16–18): the audit log's rows,
 * newest first, with no row actions (the log is read-only).
 *
 * - An audit entry: Time (shortHubDateTime, Hub time), Who (the actor, a
 *   link to their page on people.<domain> when it is a username, plus the
 *   blue "via AI" tag with the client in mono), Action (the key in mono,
 *   the detail under it), Target, Result (a badge, the error under it).
 * - An AI request (an access-log line): a tinted row, Who the user or
 *   "(no valid token)" with the grey "AI request" tag and the client,
 *   accessWhat() in mono with "<via> · <method>" under it, the resource,
 *   the decision badge with "app answered <status>" under it.
 * - Below md each row is a card as drawn; an AI request's has a blue left
 *   border.
 * - Every value is a text node. Each row and card carries
 *   data-audit-source="audit|access".
 */
import * as React from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { Bot } from 'lucide-react';
import type { AccessLine, AuditAccess, AuditEntry, AuditItem } from '@portcullis/api';
import { Badge, cn, DataTable, Mono, useSession } from '@portcullis/ui';
import { personHref, USER_RE } from '../../lib/access/model';
import { accessWhat, columns, decisionWords, resultWords, type AuditFilter, type Word } from '../../lib/audit/model';
import { shortHubDateTime, useNow } from '../../lib/time/hub-time';

export interface AuditTableProps {
  items: AuditItem[];
  filter: AuditFilter;
  /** The page's access.state: unavailable keeps the plain columns. */
  accessState?: AuditAccess['state'];
}

const EMPTY_ENTRY: AuditEntry = { time: '', actor: '', action: '', target: '', result: '' };

const entryOf = (it: AuditItem): AuditEntry => it.entry ?? EMPTY_ENTRY;

const MUTED = 'text-xs text-text-muted break-words';

function Person({ user }: { user: string }) {
  const session = useSession();
  if (!USER_RE.test(user)) return <span className="break-words">{user}</span>;
  return (
    <a
      href={personHref(session, user)}
      target="_blank"
      rel="noopener noreferrer"
      className="font-mono text-primary underline-offset-2 hover:underline"
    >
      {user}
    </a>
  );
}

function ViaAI() {
  return (
    <Badge variant="info" title="Made through the Portcullis MCP" className="gap-1">
      <Bot className="h-3 w-3" aria-hidden="true" />
      via AI
    </Badge>
  );
}

function AIRequestTag() {
  return <Badge variant="secondary">AI request</Badge>;
}

function WordBadge({ w }: { w: Word }) {
  return <Badge variant={w.variant}>{w.word}</Badge>;
}

function Tagged({ tag, client }: { tag: React.ReactNode; client?: string }) {
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1.5">
      {tag}
      {client ? <Mono className="text-xs text-text-muted">{client}</Mono> : null}
    </div>
  );
}

function Who({ it }: { it: AuditItem }) {
  if (it.source === 'access' && it.line) {
    const l = it.line;
    return (
      <div className="min-w-0">
        {l.user ? <Person user={l.user} /> : <span className="text-text-muted">(no valid token)</span>}
        <Tagged tag={<AIRequestTag />} client={l.client} />
      </div>
    );
  }
  const e = entryOf(it);
  return (
    <div className="min-w-0">
      <Person user={e.actor} />
      {e.via === 'ai' ? <Tagged tag={<ViaAI />} client={e.client} /> : null}
    </div>
  );
}

function What({ it }: { it: AuditItem }) {
  if (it.source === 'access' && it.line) {
    const l = it.line;
    return (
      <div className="min-w-0">
        <Mono className="break-all">{accessWhat(l)}</Mono>
        <div className={MUTED}>
          {l.via} · {l.method}
        </div>
      </div>
    );
  }
  const e = entryOf(it);
  return (
    <div className="min-w-0">
      <Mono className="break-all">{e.action}</Mono>
      {e.detail ? <div className={MUTED}>{e.detail}</div> : null}
    </div>
  );
}

const targetOf = (it: AuditItem) => (it.source === 'access' && it.line ? it.line.resource : entryOf(it).target);

function Outcome({ it }: { it: AuditItem }) {
  if (it.source === 'access' && it.line) {
    const l = it.line;
    return (
      <div className="min-w-0">
        <WordBadge w={decisionWords(l.decision, l.after)} />
        {l.upstream_status ? <div className={MUTED}>app answered {String(l.upstream_status)}</div> : null}
      </div>
    );
  }
  const e = entryOf(it);
  return (
    <div className="min-w-0">
      <WordBadge w={resultWords(e.result)} />
      {e.error ? <div className={MUTED}>{e.error}</div> : null}
    </div>
  );
}

function columnsFor(heads: readonly string[], when: (iso: string) => string): ColumnDef<AuditItem>[] {
  return [
    {
      id: 'time',
      header: heads[0],
      cell: ({ row }) => <span className="whitespace-nowrap tabular-nums text-text-muted">{when(row.original.time)}</span>,
    },
    { id: 'who', header: heads[1], cell: ({ row }) => <Who it={row.original} /> },
    { id: 'what', header: heads[2], cell: ({ row }) => <What it={row.original} /> },
    { id: 'target', header: heads[3], cell: ({ row }) => <span className="break-words">{targetOf(row.original)}</span> },
    { id: 'result', header: heads[4], cell: ({ row }) => <Outcome it={row.original} /> },
  ];
}

const L2 = 'mt-1 break-words text-xs text-text-muted';

function EntryCard({ e, when }: { e: AuditEntry; when: string }) {
  const where = [e.target, e.detail].filter(Boolean).join(' · ');
  return (
    <div data-audit-card="" className="min-w-0 rounded-lg border border-border bg-surface px-3 py-2.5 text-sm">
      <div data-audit-line="" className="flex flex-wrap items-center gap-2">
        <Mono className="min-w-0 flex-1 break-all font-semibold">{e.action}</Mono>
        <WordBadge w={resultWords(e.result)} />
      </div>
      <div data-audit-line="" className={cn(L2, 'flex flex-wrap items-center gap-x-1')}>
        <span>
          {when} · {e.actor}
          {e.via === 'ai' ? ' · ' : ''}
        </span>
        {e.via === 'ai' ? (
          <>
            <ViaAI />
            {e.client ? <Mono className="text-xs">{e.client}</Mono> : null}
          </>
        ) : null}
      </div>
      {where ? (
        <div data-audit-line="" className={L2}>
          {where}
        </div>
      ) : null}
      {e.error ? (
        <div data-audit-line="" className={L2}>
          {e.error}
        </div>
      ) : null}
    </div>
  );
}

function AccessCard({ l, when }: { l: AccessLine; when: string }) {
  const who = [when, l.user || '(no valid token)', l.client, 'AI request'].filter(Boolean).join(' · ');
  const where = [l.via, l.method, l.resource, l.upstream_status ? `app answered ${l.upstream_status}` : '']
    .filter(Boolean)
    .join(' · ');
  return (
    <div
      data-audit-card=""
      className="min-w-0 rounded-lg border border-border border-l-[3px] border-l-info bg-surface px-3 py-2.5 text-sm"
    >
      <div data-audit-line="" className="flex items-center gap-2">
        <span className="inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full bg-info/15 text-info-text">
          <Bot className="h-3 w-3" aria-hidden="true" />
        </span>
        <Mono className="min-w-0 flex-1 break-all font-semibold">{accessWhat(l)}</Mono>
      </div>
      <div data-audit-line="" className="mt-1">
        <WordBadge w={decisionWords(l.decision, l.after)} />
      </div>
      <div data-audit-line="" className={L2}>
        {who}
      </div>
      <div data-audit-line="" className={L2}>
        {where}
      </div>
    </div>
  );
}

const rowProps = (it: AuditItem) => ({ 'data-audit-source': it.source });

export function AuditTable({ items, filter, accessState }: AuditTableProps) {
  const zone = useSession().time_zone || 'UTC';
  const now = useNow();
  const when = React.useCallback((iso: string) => shortHubDateTime(iso, zone, now), [zone, now]);
  const heads = columns(filter, accessState);
  const cols = React.useMemo(() => columnsFor(heads, when), [heads, when]);
  return (
    <div data-audit-table="" className="min-w-0">
      <DataTable
        columns={cols}
        data={items}
        rowProps={rowProps}
        // AI requests are told apart from changes by a tinted row (note 17).
        className="[&_tr[data-audit-source=access]]:bg-info/5"
        renderCard={(it) =>
          it.source === 'access' && it.line ? (
            <AccessCard l={it.line} when={when(it.time)} />
          ) : (
            <EntryCard e={entryOf(it)} when={when(it.time)} />
          )
        }
      />
    </div>
  );
}
