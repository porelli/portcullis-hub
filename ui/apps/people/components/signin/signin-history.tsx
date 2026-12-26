'use client';

/**
 * <SignInHistory>: the sign-in history (the old loadHistory /
 * historyHtml): newest first, 20 at a time, Show older with the opaque
 * `next` cursor (one request at a time), Refresh from the start; the
 * unknown-sources note above. Each entry is text, with data-hist-kind
 * (ok | failed | imp).
 */
import * as React from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { requestJSON, type HistoryPage } from '@portcullis/api';
import { Button, shortHubDateTime, useSession } from '@portcullis/ui';
import { historyLine, unknownNote } from '../../lib/signin/methods';

export const HISTORY_PAGE = 20;

export const signinHistoryKey = (url: string) => ['signin-history', url] as const;

export function historyURL(url: string, before: string): string {
  return `${url}?limit=${HISTORY_PAGE}` + (before ? `&before=${encodeURIComponent(before)}` : '');
}

export function SignInHistory({ url, headingId = 'msi-hist-h' }: { url: string; headingId?: string }) {
  const zone = useSession().time_zone || 'UTC';
  const when = React.useCallback((iso: string) => shortHubDateTime(iso, zone, Date.now()), [zone]);
  const q = useInfiniteQuery({
    queryKey: signinHistoryKey(url),
    retry: false,
    initialPageParam: '',
    queryFn: ({ pageParam }) => requestJSON<HistoryPage>(historyURL(url, pageParam)),
    getNextPageParam: (last) => (typeof last?.next === 'string' && last.next ? last.next : undefined),
  });
  const pages = q.data?.pages || [];
  const entries = pages.flatMap((p) => (Array.isArray(p?.entries) ? p.entries : []));
  const unknown = Array.from(new Set(pages.flatMap((p) => (Array.isArray(p?.unknown) ? p.unknown : []))));
  const note = unknownNote(unknown);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id={headingId} className="text-sm font-semibold">
          Sign-in history
        </h3>
        <span className="flex-1" />
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-msi-act="hist-reload"
          onClick={() => void q.refetch()}
          disabled={q.isFetching}
        >
          <RefreshCw className="size-4" aria-hidden="true" />
          Refresh
        </Button>
      </div>
      {q.isError && !pages.length ? (
        <p className="text-sm text-warn-text">
          Couldn’t load the history: {q.error instanceof Error ? q.error.message : String(q.error)}
        </p>
      ) : q.isPending ? (
        <p className="text-sm text-text-muted">Loading…</p>
      ) : (
        <>
          {note && (
            <p role="note" className="msi-unknown text-sm text-warn-text">
              {note}
            </p>
          )}
          {entries.length === 0 ? (
            <p className="text-sm text-text-muted">Nothing yet.</p>
          ) : (
            <ol data-msi-hist="" aria-labelledby={headingId} className="divide-y divide-border text-sm">
              {entries.map((e, i) => {
                const l = historyLine(e);
                return (
                  <li key={i} data-hist-kind={l.kind} className="min-w-0 py-1.5">
                    <span className="whitespace-nowrap text-text-muted">{when(String(e.time || ''))}</span>{' '}
                    <span className={'break-words ' + (l.kind === 'failed' ? 'text-warn-text' : '')}>{l.what}</span>
                    {l.where && <span className="block text-xs text-text-muted">{l.where}</span>}
                  </li>
                );
              })}
            </ol>
          )}
          {q.isFetchNextPageError && (
            <p className="text-sm text-warn-text">
              Couldn’t load older entries: {q.error instanceof Error ? q.error.message : String(q.error)}
            </p>
          )}
          {q.hasNextPage && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-msi-act="hist-more"
              disabled={q.isFetchingNextPage}
              onClick={() => void q.fetchNextPage()}
            >
              Show older
            </Button>
          )}
        </>
      )}
    </div>
  );
}
