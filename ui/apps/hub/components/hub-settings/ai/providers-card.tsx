'use client';

/**
 * <ProvidersCard providers kinds error onRetry onEdit onAdd note?> (was
 * index.html aiProvidersHtml; the mockup's providers_card): Settings → AI's
 * "Model providers" card (id "ai-providers").
 *
 * - Add a model provider… (data-ai-prov-add, a write) in the card head.
 * - Desktop: a DataTable (data-ai-providers), one row data-ai-provider per
 *   provider: Provider (bold label, <Mono> name, the egress line), Kind
 *   (the API's label, else "Unknown kind <k>.", the <Mono> base URL),
 *   Models (modelsWords), Credentials (credentialsWords, each secret's
 *   <Mono> field and secretStatus), Used by (one line per use, the group
 *   linked to people.<domain>) and Edit… (data-ai-prov-edit, visible) with
 *   a ⋯ menu holding Delete… (data-ai-prov-del).
 * - Below md: each provider is a stacked card as drawn, with Edit… and a
 *   trash button ("Delete <name>", data-ai-prov-del), both 44 px.
 * - Empty: the old empty words.
 * - A failed read: "The model providers couldn't be loaded: …" with Try
 *   again, in the card (the AI support card stays).
 * - #ai-providers-result holds the notes: the caller's (the deep link's,
 *   Task 6) and a delete refusal that came after its dialog closed.
 *
 * A kind missing from kinds can't be edited: Edit… is off. While
 * impersonating Add and Delete are off with READ_ONLY_REASON and send
 * nothing; Edit… stays on (the sheet shows the definition, its Save is
 * off). Every label and server text is text (Review Focus 6).
 */
import * as React from 'react';
import { MoreHorizontal, Plus, Trash2 } from 'lucide-react';
import type { ColumnDef } from '@tanstack/react-table';
import type { ProviderKindView, ProviderView } from '@portcullis/api';
import {
  Button,
  DataTable,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Mono,
  READ_ONLY_REASON,
  Skeleton,
  cn,
  useCanWrite,
  useSession,
} from '@portcullis/ui';
import {
  credentialsWords,
  egressText,
  kindOf,
  modelsWords,
  secretStatus,
  usedByWords,
} from '../../../lib/hub-settings/ai/model';
import { useDeleteProvider } from '../../../lib/hub-settings/ai/queries';
import type { Refusal } from '../../../lib/hub-settings/refusal';
import { useHubTime } from '../../../lib/time/hub-time';
import { SettingsCard } from '../settings-card';
import { AILoadError } from './load-error';
import { deleteProvider, providerLabel, ProviderRefusal, selectorsOf } from './delete-provider';

export const PROVIDERS_SUB =
  'Where the AI page apps (a template with an AI page, like LibreChat) send what people type there. Secrets are write-only: stored on the Hub and in the selecting AI pages’ environment only, never shown again.';
export const PROVIDERS_EMPTY =
  'No model provider yet. An AI page without one shows “No model provider configured; ask your administrator”.';
export const PROVIDERS_LOAD_FAILED = "The model providers couldn't be loaded";
const ADD = 'Add a model provider…';

const WRAP = '[overflow-wrap:anywhere]';
const TOUCH = 'min-h-[var(--pc-touch)]';

export interface ProvidersCardProps {
  /** GET /api/ai/providers' providers; undefined while loading. */
  providers?: ProviderView[];
  kinds?: ProviderKindView[];
  /** The read's failure: shown in the card with Try again (onRetry). */
  error?: Error | null;
  onRetry?: () => void;
  /** Edit… (Task 6 opens the sheet in edit mode). */
  onEdit?: (p: ProviderView) => void;
  /** Add a model provider… (Task 6 opens the sheet in add mode). */
  onAdd?: () => void;
  /** A note for #ai-providers-result (the deep link's, Task 6). */
  note?: React.ReactNode;
}

/** The phone card's egress line (the mockup's shorter words). */
const egressShort = (label: string) => `What people send on the AI page goes to ${label}.`;

/** Each secret's field and status: "key: not set (Ollama needs none)". */
function secretLines(p: ProviderView, kind: ProviderKindView | undefined, date: (iso: string) => string) {
  return Object.keys(p.secrets || {}).map((f) => {
    const sv = p.secrets[f];
    const note = kind?.fields.find((x) => x.name === f && x.secret)?.note;
    return { field: f, status: secretStatus(sv, date), note: !sv?.set && note ? note : undefined };
  });
}

function SecretLine({ s }: { s: ReturnType<typeof secretLines>[number] }) {
  return (
    <>
      <Mono className="text-xs">{s.field}</Mono>: {s.status}
      {s.note ? ` (${s.note})` : ''}
    </>
  );
}

function KindWords({ p, kind }: { p: ProviderView; kind: ProviderKindView | undefined }) {
  return kind ? <>{kind.label}</> : <span className="text-danger-text">Unknown kind {p.kind}.</span>;
}

/** The Used by column: one line per use, or "no AI page". */
function Uses({ p }: { p: ProviderView }) {
  const { people_url: peopleUrl } = useSession();
  if (!p.used_by?.length) return <span className="text-sm text-text-muted">no AI page</span>;
  return (
    <div className="space-y-0.5 text-sm">
      {p.used_by.map((u, i) => {
        const w = usedByWords(u, peopleUrl);
        return (
          <div key={`${i}:${u.instance}`} data-ai-use="" className={WRAP}>
            <Mono className="text-xs">{w.instance}</Mono> (
            {w.group ? (
              peopleUrl ? (
                <a className="text-accent underline" href={w.group.href} target="_blank" rel="noopener">
                  {w.group.name}
                </a>
              ) : (
                <Mono className="text-xs">{w.group.name}</Mono>
              )
            ) : (
              'no access group'
            )}
            , {w.people}
            {w.restarts ? ', running: a change restarts it' : ''})
          </div>
        );
      })}
    </div>
  );
}

interface RowActions {
  onEdit?: (p: ProviderView) => void;
  onDelete: (p: ProviderView) => void;
  canWrite: boolean;
}

function EditButton({ p, kind, onEdit, sm }: { p: ProviderView; kind: ProviderKindView | undefined; onEdit?: (p: ProviderView) => void; sm?: boolean }) {
  return (
    <Button
      type="button"
      variant="outline"
      size={sm ? 'sm' : 'default'}
      className={sm ? undefined : TOUCH}
      data-ai-prov-edit={p.name}
      disabled={!kind}
      title={kind ? undefined : `Unknown kind ${p.kind}.`}
      onClick={() => onEdit?.(p)}
    >
      Edit…
    </Button>
  );
}

function RowMenu({ p, actions }: { p: ProviderView; actions: RowActions }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={`More actions for ${p.name}`} style={{ minWidth: 'var(--pc-touch)' }}>
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem
          disabled={!actions.canWrite}
          className={cn(TOUCH, 'text-danger-text')}
          onSelect={() => actions.onDelete(p)}
          data-ai-prov-del={p.name}
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" />
          Delete…
          {!actions.canWrite ? <span className="ml-2 text-xs text-text-muted">{READ_ONLY_REASON}</span> : null}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** One provider as a phone card (the mockup's srow). */
function ProviderCardRow({ p, kinds, actions }: { p: ProviderView; kinds?: ProviderKindView[]; actions: RowActions }) {
  const { date } = useHubTime();
  const kind = kindOf(kinds, p.kind);
  const label = providerLabel(p);
  const secrets = secretLines(p, kind, date);
  const users = selectorsOf(p);
  return (
    <div className="space-y-2 rounded-lg border border-border bg-surface p-3">
      <p data-ai-line="" className={WRAP}>
        <b>{label}</b> <Mono className="text-xs text-text-muted">{p.name}</Mono>
      </p>
      <p data-ai-line="" className={cn('text-sm', WRAP)}>
        <KindWords p={p} kind={kind} />
        {p.base_url ? (
          <>
            {' · '}
            <Mono className="text-xs">{p.base_url}</Mono>
          </>
        ) : null}
      </p>
      <p data-ai-line="" className={cn('text-sm', WRAP)}>
        Models: {modelsWords(p)}
      </p>
      <p data-ai-line="" className={cn('text-sm', WRAP)}>
        Credentials: {credentialsWords(p)}
        {' · '}
        {secrets.length
          ? secrets.map((s, i) => (
              <React.Fragment key={s.field}>
                {i ? ', ' : ''}
                <SecretLine s={s} />
              </React.Fragment>
            ))
          : '—'}
      </p>
      <p data-ai-line="" className={cn('text-sm', WRAP)}>
        Used by:{' '}
        {users.length
          ? users.map((u, i) => (
              <React.Fragment key={u}>
                {i ? ', ' : ''}
                <Mono className="text-xs">{u}</Mono>
              </React.Fragment>
            ))
          : 'no AI page'}
      </p>
      <p data-ai-line="" className={cn('text-sm text-text-muted', WRAP)}>
        {egressShort(label)}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <EditButton p={p} kind={kind} onEdit={actions.onEdit} />
        <Button
          write
          type="button"
          variant="outline"
          aria-label={`Delete ${p.name}`}
          className={cn(TOUCH, 'min-w-[var(--pc-touch)] px-0 text-danger-text')}
          data-ai-prov-del={p.name}
          onClick={() => actions.onDelete(p)}
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}

export function ProvidersCard({ providers, kinds, error, onRetry, onEdit, onAdd, note }: ProvidersCardProps) {
  const { date } = useHubTime();
  const canWrite = useCanWrite();
  const del = useDeleteProvider();
  const [late, setLate] = React.useState<Refusal | null>(null);
  const { mutateAsync } = del;

  const onDelete = React.useCallback(
    (p: ProviderView) => {
      // While impersonating the controls are off; nothing is sent either way.
      if (!canWrite) return;
      setLate(null);
      void deleteProvider(p, { del: mutateAsync, onLate: setLate });
    },
    [canWrite, mutateAsync]
  );
  const actions: RowActions = React.useMemo(() => ({ onEdit, onDelete, canWrite }), [onEdit, onDelete, canWrite]);

  // Memoised: flexRender treats each new cell function as a new component
  // type, so columns built on every render would remount every cell (the
  // focused Edit… lost, an open row menu closed) on any re-render.
  const columns = React.useMemo<ColumnDef<ProviderView>[]>(() => [
    {
      id: 'provider',
      header: 'Provider',
      cell: ({ row: { original: p } }) => {
        const label = providerLabel(p);
        return (
          <div className={cn('min-w-0 max-w-[18rem]', WRAP)}>
            <b>{label}</b> <Mono className="text-xs text-text-muted">{p.name}</Mono>
            <p className="mt-0.5 text-xs text-text-muted">{egressText(label)}</p>
          </div>
        );
      },
    },
    {
      id: 'kind',
      header: 'Kind',
      cell: ({ row: { original: p } }) => (
        <div className={cn('max-w-[14rem] text-sm', WRAP)}>
          <KindWords p={p} kind={kindOf(kinds, p.kind)} />
          {p.base_url ? (
            <p className="mt-0.5 text-xs text-text-muted">
              <Mono className={cn('text-xs', WRAP)}>{p.base_url}</Mono>
            </p>
          ) : null}
        </div>
      ),
    },
    {
      id: 'models',
      header: 'Models',
      cell: ({ row: { original: p } }) => <span className={cn('text-sm', WRAP)}>{modelsWords(p)}</span>,
    },
    {
      id: 'credentials',
      header: 'Credentials',
      cell: ({ row: { original: p } }) => (
        <div className="text-sm">
          {credentialsWords(p)}
          {secretLines(p, kindOf(kinds, p.kind), date).map((s) => (
            <p key={s.field} className={cn('mt-0.5 text-xs text-text-muted', WRAP)}>
              <SecretLine s={s} />
            </p>
          ))}
        </div>
      ),
    },
    { id: 'used', header: 'Used by', cell: ({ row: { original: p } }) => <Uses p={p} /> },
    {
      id: 'actions',
      header: () => <span className="sr-only">Actions</span>,
      cell: ({ row: { original: p } }) => (
        <span className="inline-flex items-center gap-1 whitespace-nowrap">
          <EditButton p={p} kind={kindOf(kinds, p.kind)} onEdit={onEdit} sm />
          <RowMenu p={p} actions={actions} />
        </span>
      ),
    },
  ], [kinds, date, onEdit, actions]);

  let body: React.ReactNode;
  if (error && !providers) {
    body = <AILoadError what={PROVIDERS_LOAD_FAILED} hook="providers" error={error} onRetry={() => onRetry?.()} />;
  } else if (!providers) {
    body = <Skeleton data-ai-loading="providers" className="h-24 w-full" />;
  } else if (!providers.length) {
    body = <p className="text-sm text-text-muted">{PROVIDERS_EMPTY}</p>;
  } else {
    body = (
      <div data-ai-providers="">
        <DataTable
          columns={columns}
          data={providers}
          rowProps={(p) => ({ 'data-ai-provider': p.name })}
          renderCard={(p) => <ProviderCardRow p={p} kinds={kinds} actions={actions} />}
        />
      </div>
    );
  }

  const add = providers ? (
    <Button write type="button" variant="outline" size="sm" data-ai-prov-add="" onClick={() => onAdd?.()}>
      <Plus className="h-4 w-4" aria-hidden="true" />
      {ADD}
    </Button>
  ) : null;

  return (
    <SettingsCard id="ai-providers" title="Model providers" sub={PROVIDERS_SUB} actions={add}>
      <div className="space-y-3">
        {body}
        <div id="ai-providers-result" aria-live="polite" className="space-y-2 empty:hidden">
          {note}
          {late ? <ProviderRefusal refusal={late} /> : null}
        </div>
      </div>
    </SettingsCard>
  );
}
