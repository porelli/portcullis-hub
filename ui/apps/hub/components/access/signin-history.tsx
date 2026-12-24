'use client';

/**
 * <SignInHistory> (web/access.js renderSignins() / loadHistory(); Access
 * mockup (d)): Access → Sign-in history, ACCESS_SLOTS.sections.signins.
 *
 * - The person field: <Input list> over useDirectoryUsernames() with the
 *   hint, plus Show (Enter submits). Show lowercases and trims the name; a
 *   name outside USER_RE is refused with the old words and nothing is
 *   sent; a valid one moves the page with go() (replaceState):
 *   /access/?section=signins&user=<u>. The same name again reads it again.
 * - The results (data-hist-out): "Sign-in history of <u>, newest first."
 *   with Open <u>'s page (people.<domain>), the unknown note (warn), and
 *   When / What / From, one row data-hist-kind="<kind>" per entry with the
 *   kind's icon and badge (KIND_STYLE) and whatText(); From is
 *   "<browser> · <ip>" or "—". Older (data-hist-older) while `next` is
 *   set passes it back as `before`, as it came. "Nothing yet." when empty.
 * - Before anyone is picked: "Pick a person", pointing at the Live page.
 * - A failed load: "Couldn't load <u>'s history: <status> <message>." with
 *   Try again.
 * - Browsers, details and every other server string are text nodes.
 */
import * as React from 'react';
import Link from 'next/link';
import type { ColumnDef } from '@tanstack/react-table';
import { AlertTriangle, History, XCircle } from 'lucide-react';
import { ApiError, type HistoryEntry } from '@portcullis/api';
import { Badge, Button, cn, DataTable, EmptyState, Input, Label, Mono, Skeleton, useSession } from '@portcullis/ui';
import { kindStyle, sourceWords, whatText } from '../../lib/access/history';
import { personHref, USER_RE } from '../../lib/access/model';
import { useDirectoryUsernames, useSignInHistory } from '../../lib/access/queries';
import { useHubTime, type HubTime } from '../../lib/time/hub-time';
import type { SlotProps } from './slots';

export const BAD_USERNAME = 'A username is 1 to 64 characters: a-z, 0-9, ".", "_" or "-".';

const TONE: Record<string, string> = { danger: 'text-danger-text', warn: 'text-warn-text', secondary: 'text-text-muted' };

const fromText = (e: HistoryEntry) => [e.browser, e.ip].filter(Boolean).join(' · ') || '—';

function What({ e }: { e: HistoryEntry }) {
  const s = kindStyle(e.kind);
  const Icon = s.icon;
  return (
    <span className="flex min-w-0 items-start gap-2">
      <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', TONE[s.variant])} aria-hidden="true" />
      <span className="min-w-0 break-words">{whatText(e)}</span>
      {s.word && <Badge variant={s.variant}>{s.word}</Badge>}
    </span>
  );
}

function errorText(err: Error): string {
  const message = (err.message || 'failed').trim().replace(/\.+$/, '');
  const status = err instanceof ApiError && err.status ? `${err.status} ` : '';
  return status + message;
}

function LoadError({ user, error, onRetry }: { user: string; error: Error; onRetry: () => void }) {
  return (
    <div
      role="alert"
      data-hist-error=""
      className="flex flex-wrap items-center gap-2 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm"
    >
      <XCircle className="h-4 w-4 shrink-0 text-danger-text" aria-hidden="true" />
      <span className="min-w-0 break-words">
        Couldn&apos;t load {user}&apos;s history: <Mono>{errorText(error)}</Mono>.
      </span>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

function columnsFor(t: HubTime): ColumnDef<HistoryEntry>[] {
  return [
    {
      id: 'when',
      header: 'When',
      cell: ({ row }) => <span className="whitespace-nowrap tabular-nums">{t.short(row.original.time)}</span>,
    },
    { id: 'what', header: 'What', cell: ({ row }) => <What e={row.original} /> },
    { id: 'from', header: 'From', cell: ({ row }) => <span className="break-words">{fromText(row.original)}</span> },
  ];
}

function Card({ e, t }: { e: HistoryEntry; t: HubTime }) {
  return (
    <div className="min-w-0 space-y-1 rounded-lg border border-border bg-surface p-3 text-sm">
      <What e={e} />
      <p className="break-words text-text-muted">
        {t.short(e.time)} · {fromText(e)}
      </p>
    </div>
  );
}

const rowProps = (e: HistoryEntry) => ({ 'data-hist-kind': e.kind });

function Results({ user }: { user: string }) {
  const session = useSession();
  const t = useHubTime();
  const q = useSignInHistory(user);
  const columns = React.useMemo(() => columnsFor(t), [t]);

  if (q.error && !q.data) return <LoadError user={user} error={q.error} onRetry={() => void q.refetch()} />;
  if (!q.data) return <Skeleton data-hist-loading="" className="h-32 w-full" />;

  const pages = q.data.pages;
  const entries = pages.flatMap((p) => p.entries || []);
  const unknown = Array.from(new Set(pages.flatMap((p) => p.unknown || []))).map(sourceWords);
  const last = pages[pages.length - 1];

  return (
    <div className="min-w-0 space-y-3">
      <p className="break-words text-sm">
        Sign-in history of{' '}
        <a
          href={personHref(session, user)}
          target="_blank"
          rel="noopener noreferrer"
          className="font-mono text-primary underline-offset-2 hover:underline"
        >
          {user}
        </a>
        , newest first.{' '}
        <a
          href={personHref(session, user)}
          target="_blank"
          rel="noopener noreferrer"
          className="text-primary underline-offset-2 hover:underline"
        >
          Open {user}&apos;s page
        </a>
      </p>
      {unknown.length > 0 && (
        <div
          data-hist-unknown=""
          className="flex items-start gap-2 break-words rounded border border-warn/60 bg-warn/10 p-3 text-sm"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn-text" aria-hidden="true" />
          <span className="min-w-0">
            Some of the history couldn&apos;t be read right now ({unknown.join(', ')}): what&apos;s shown may be
            incomplete.
          </span>
        </div>
      )}
      {entries.length ? (
        <DataTable columns={columns} data={entries} rowProps={rowProps} renderCard={(e) => <Card e={e} t={t} />} />
      ) : (
        <p data-hist-empty="" className="text-sm text-text-muted">
          Nothing yet.
        </p>
      )}
      {q.isFetchNextPageError && q.error && (
        <LoadError user={user} error={q.error} onRetry={() => void q.fetchNextPage()} />
      )}
      {last?.next && !q.isFetchNextPageError && (
        <div>
          <Button
            type="button"
            variant="outline"
            data-hist-older=""
            disabled={q.isFetchingNextPage}
            onClick={() => void q.fetchNextPage()}
          >
            Older
          </Button>
        </div>
      )}
    </div>
  );
}

export function SignInHistory({ params, go }: SlotProps) {
  const ids = React.useId();
  const people = useDirectoryUsernames();
  const user = params.user;
  const [who, setWho] = React.useState(user);
  const [bad, setBad] = React.useState(false);
  const [seen, setSeen] = React.useState(user);
  if (seen !== user) {
    setSeen(user);
    setWho(user);
    setBad(false);
  }
  const q = useSignInHistory(user);

  const show = () => {
    const u = who.trim().toLowerCase();
    setWho(u);
    if (!USER_RE.test(u)) {
      setBad(true);
      return;
    }
    setBad(false);
    if (u === user) void q.refetch();
    else go({ section: 'signins', params: { user: u } });
  };

  const refused = bad || (user !== '' && !USER_RE.test(user));

  return (
    <div className="min-w-0 space-y-4">
      <form
        className="flex min-w-0 flex-col gap-2 md:flex-row md:flex-wrap md:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          show();
        }}
      >
        <div className="min-w-0 space-y-1 md:w-64">
          <Label htmlFor={`${ids}-who`}>Person</Label>
          <Input
            id={`${ids}-who`}
            list={`${ids}-people`}
            className="font-mono"
            placeholder="username, e.g. alice"
            autoComplete="off"
            spellCheck={false}
            aria-describedby={`${ids}-hint`}
            aria-invalid={refused || undefined}
            value={who}
            onChange={(e) => setWho(e.target.value)}
          />
          <datalist id={`${ids}-people`}>
            {people.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
          <p id={`${ids}-hint`} className="text-xs text-text-muted">
            Pick from the list or type a username.
          </p>
        </div>
        <Button type="submit" variant="outline" className="max-md:w-full md:mb-5">
          Show
        </Button>
      </form>

      <div data-hist-out="" className="min-w-0">
        {refused ? (
          <p role="alert" data-hist-bad="" className="flex items-start gap-2 text-sm text-danger-text">
            <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{BAD_USERNAME}</span>
          </p>
        ) : user ? (
          <Results user={user} />
        ) : (
          <EmptyState
            data-hist-pick=""
            title="Pick a person"
            description="There's no server-wide feed: the history is per person. The Live page has the last hour's sign-ins for everyone."
          >
            <History className="mx-auto h-6 w-6 text-text-muted" aria-hidden="true" />
            <Link href="/live/" className="mt-2 block text-sm text-primary underline-offset-2 hover:underline">
              Open the Live page
            </Link>
          </EmptyState>
        )}
      </div>
    </div>
  );
}
