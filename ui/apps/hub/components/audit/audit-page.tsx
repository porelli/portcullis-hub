'use client';

/**
 * <AuditPage>: /audit/ (the old #audit tab, web/directory.js renderAudit /
 * loadAudit; the Plan 8 mockup's audit.html). Hub listener, administrators
 * only, read-only, no polling: GET /api/audit on open, on a filter change,
 * on Refresh and on Older (useAudit).
 *
 * - The header: "Audit", the status line "<span id="pd-audit-h">heading
 *   </span> · newest first · read <ago>", and Refresh
 *   (data-act="audit-reload": back to the first page, read again).
 * - The intro, then in order: <AuditFilter> (a change reads that filter's
 *   first page), the access log's unavailable note (data-audit-unavailable,
 *   from the last page's access.state: the page never asks another URL;
 *   the columns are the access set once any page read the log), the
 *   incomplete note (data-audit-incomplete, from the answer's incomplete),
 *   <AuditTable> (or the empty words: with ai and access an empty page with
 *   a next says the newest part had nothing), then Older while the last page has
 *   a next, else "That’s the whole audit log.".
 * - A failed first-page read (on open, a filter change or Refresh):
 *   "Failed to load the audit log: <status> <message>." with Try again
 *   (role="alert", refresh()) in place of the rows; a failed Older keeps
 *   the rows, its Try again reads that page again.
 * - The copy is the mockup's, with its typographic quotes (ruling R13).
 */
import * as React from 'react';
import { AlertTriangle, Info, RefreshCw, XCircle } from 'lucide-react';
import { ApiError } from '@portcullis/api';
import { Button, EmptyState, Mono, Skeleton } from '@portcullis/ui';
import { emptyWords, heading, type AuditFilter as Filter } from '../../lib/audit/model';
import { useAudit } from '../../lib/audit/queries';
import { AuditFilter } from './audit-filter';
import { AuditTable } from './audit-table';

export const AUDIT_INTRO =
  'Every change made on the Hub and on the people page (people, groups, app settings, AI). Pick \u201cvia AI\u201d to see only the changes made through the Portcullis MCP, or add the AI requests from the access log.';

function errorText(err: Error): string {
  const message = (err.message || 'failed').trim().replace(/\.+$/, '');
  const status = err instanceof ApiError && err.status ? `${err.status} ` : '';
  return status + message;
}

function LoadError({ error, onRetry }: { error: Error; onRetry: () => void }) {
  return (
    <div
      role="alert"
      data-audit-error=""
      className="flex flex-wrap items-center gap-2 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm"
    >
      <XCircle className="h-4 w-4 shrink-0 text-danger-text" aria-hidden="true" />
      <span className="min-w-0 break-words">
        Failed to load the audit log: <Mono>{errorText(error)}</Mono>.
      </span>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

const NOTE = 'flex items-start gap-2 break-words rounded-lg border p-3 text-sm';

export function AuditPage() {
  const [filter, setFilter] = React.useState<Filter>('all');
  const { query, pages, items, incomplete, access, accessState, refresh, readAgo } = useAudit(filter);
  const loaded = query.data !== undefined;
  const last = pages[pages.length - 1];
  const empty = emptyWords(filter, Boolean(last?.next));

  return (
    <section className="min-w-0 space-y-4 p-4 md:p-6">
      <header className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0 space-y-1">
          <h1 className="text-xl font-semibold">Audit</h1>
          <p data-audit-status="" className="break-words text-sm text-text-muted">
            <span id="pd-audit-h">{heading(filter, pages)}</span> · newest first
            {readAgo ? ` · read ${readAgo}` : ''}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-act="audit-reload"
          className="max-md:w-full md:self-start"
          onClick={() => void refresh()}
        >
          <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />
          Refresh
        </Button>
      </header>
      <p className="max-w-3xl text-sm text-text-muted">{AUDIT_INTRO}</p>
      <AuditFilter value={filter} onChange={setFilter} />

      {query.error && !query.isFetchNextPageError ? (
        // The first page's read failed (on open, a filter change or Refresh): the alert, no rows, as drawn.
        <LoadError error={query.error} onRetry={() => void refresh()} />
      ) : !loaded ? (
        <Skeleton data-audit-loading="" className="h-32 w-full" />
      ) : (
        <>
          {access?.state === 'unavailable' && (
            <div data-audit-unavailable="" className={`${NOTE} border-info/40 bg-info/10`}>
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-info-text" aria-hidden="true" />
              <span className="min-w-0">
                The AI access log can{'\u2019'}t be read right now
                {access.why ? (
                  <>
                    {' ('}
                    <Mono>{access.why}</Mono>
                    {')'}
                  </>
                ) : null}
                : showing the changes made via AI only.
              </span>
            </div>
          )}
          {incomplete && (
            <div data-audit-incomplete="" className={`${NOTE} border-warn/60 bg-warn/10`}>
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn-text" aria-hidden="true" />
              <span className="min-w-0">
                Some AI requests may be missing: a gate replica{'\u2019'}s access log couldn{'\u2019'}t all be read right now.
              </span>
            </div>
          )}
          {items.length ? (
            <AuditTable items={items} filter={filter} accessState={accessState} />
          ) : (
            <EmptyState data-audit-empty="" headingLevel={2} title={empty.title} description={empty.body} />
          )}
          {query.isFetchNextPageError && query.error ? (
            <LoadError error={query.error} onRetry={() => void query.fetchNextPage()} />
          ) : last?.next ? (
            <div>
              <Button
                type="button"
                variant="outline"
                data-audit-older=""
                className="max-md:w-full"
                disabled={query.isFetchingNextPage}
                onClick={() => void query.fetchNextPage()}
              >
                Older
              </Button>
            </div>
          ) : items.length ? (
            <p data-audit-end="" className="text-sm text-text-muted">
              That{'\u2019'}s the whole audit log.
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}
