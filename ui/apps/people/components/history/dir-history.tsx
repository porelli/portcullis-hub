'use client';

/**
 * A person's or a group's directory history (web/directory.js historyHtml;
 * the mockup's audit_card): GET /api/directory/audit?user= | ?group=,
 * read once on open and again on Refresh (no polling). Each entry is text:
 * the time in the Hub's zone, the words from the fields the Hub parsed,
 * the result's tag and who did it; the raw line is in the title and in an
 * sr-only span. 9b mounts it on the person page (#pd-pp-hist-h), 9c on the
 * group page (#pd-gp-hist-h).
 */
import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { History, RefreshCw } from 'lucide-react';
import { api, unwrap, type DirHistoryEntry } from '@portcullis/api';
import { Badge, Button, shortHubDateTime, useDay, useSession } from '@portcullis/ui';
import { actorWords, historyWords, rawLine, resultTag, visible, type HistoryScope } from '../../lib/person/history';

export interface DirHistoryProps {
  scope: HistoryScope;
  /** The card heading's id (person: pd-pp-hist-h, group: pd-gp-hist-h). */
  headingId: string;
  title: string;
  sub: string;
}

/** The query key of a scope's history. */
export function dirHistoryKey(scope: HistoryScope): readonly unknown[] {
  return 'user' in scope ? ['dir-history', 'user', scope.user] : ['dir-history', 'group', scope.group];
}

export function DirHistory({ scope, headingId, title, sub }: DirHistoryProps) {
  const zone = useSession().time_zone || 'UTC';
  const when = React.useCallback((iso: string) => shortHubDateTime(iso, zone, Date.now()), [zone]);
  const day = useDay();
  const q = useQuery({
    queryKey: dirHistoryKey(scope),
    retry: false,
    queryFn: async () =>
      unwrap<DirHistoryEntry[]>(
        await api.GET('/api/directory/audit', {
          params: { query: 'user' in scope ? { user: scope.user } : { group: scope.group } },
        })
      ),
  });
  const items = q.data ? visible(Array.isArray(q.data) ? q.data : []) : undefined;
  return (
    <section aria-labelledby={headingId} className="min-w-0 space-y-3 rounded-lg border border-border bg-surface p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id={headingId} className="flex items-center gap-2 text-lg font-semibold">
          <History className="size-4" aria-hidden="true" />
          {title}
        </h2>
        <span className="flex-1" />
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-act="gp-hist-reload"
          onClick={() => void q.refetch()}
          disabled={q.isFetching}
        >
          <RefreshCw className="size-4" aria-hidden="true" />
          Refresh
        </Button>
      </div>
      <p className="text-sm text-text-muted">{sub}</p>
      {q.isError ? (
        <p role="alert" className="text-sm text-danger-text">
          Can&apos;t load the history: {q.error instanceof Error ? q.error.message : String(q.error)}.
        </p>
      ) : items === undefined ? (
        <p className="text-sm text-text-muted">Loading…</p>
      ) : items.length === 0 ? (
        <p className="text-sm text-text-muted">Nothing yet.</p>
      ) : (
        <ol className="hist space-y-2">
          {items.map((e, i) => {
            const tag = resultTag(e);
            const line = rawLine(e);
            return (
              <li key={i} title={line} className="min-w-0 text-sm">
                <span className="whitespace-nowrap text-text-muted">{when(String(e.time || ''))}</span>{' '}
                <span className="break-words">{historyWords(e, scope, day)}</span>
                {tag && (
                  <>
                    {' '}
                    <Badge variant={tag.tone}>{tag.word}</Badge>
                  </>
                )}
                <span className="block text-text-muted">{actorWords(e)}</span>
                {e.error ? <span className="block text-xs text-text-muted">{e.error}</span> : null}
                <span className="sr-only">{line}</span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
