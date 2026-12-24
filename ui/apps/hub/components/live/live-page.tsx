'use client';

/**
 * <LivePage>: /live/ (the old #live tab, web/live.js render and refresh;
 * contract §11.13): what is happening now. GET /api/live every 10 s, only
 * while the tab is visible (usePoll); leaving the page stops it.
 *
 * - The status line (data-live-head): "updated <n> s ago · what is
 *   happening now, refreshed every 10 s while this page is shown", or
 *   "paused while this tab is hidden · …" while hidden.
 * - A failed read (data-live-error) keeps the last answer on screen
 *   (TanStack keeps data on error): "The page couldn’t be refreshed:
 *   <msg> (showing the last answer, from HH:MM:SS). Trying again in <n>
 *   s." — <n> is usePoll's back-off for the failures in a row, counted
 *   here per read as usePoll counts them (Review Focus 5). <msg> is the
 *   JSON body's error, else "<status> <reason>", as the old page.
 */
import * as React from 'react';
import { ApiError, SessionLostError, UNAVAILABLE_KIND, api, type LiveView } from '@portcullis/api';
import { Mono, Skeleton, cn, useDocumentVisible, usePoll } from '@portcullis/ui';
import { useHubTime, useNow } from '../../lib/time/hub-time';
import { LIVE_POLL_MS, hhmmss, nextPollSeconds, refreshMessage } from '../../lib/live/model';
import { LiveSections } from './live-sections';

export const LIVE_KEY = ['live'] as const;

/** A failed read, with the failures in a row so far (usePoll's back-off counter). */
class LiveReadError extends Error {
  constructor(
    message: string,
    public fails: number
  ) {
    super(message);
    this.name = 'LiveReadError';
  }
}

const SUFFIX = 'what is happening now, refreshed every 10 s while this page is shown';

export function LivePage() {
  const fails = React.useRef(0);
  const read = React.useCallback(async (): Promise<LiveView> => {
    try {
      const res = await api.GET('/api/live', {});
      if (res.data !== undefined) {
        fails.current = 0;
        return res.data;
      }
      throw new Error(refreshMessage(res.response.status, res.response.statusText, res.error));
    } catch (e) {
      if (e instanceof SessionLostError) throw e;
      fails.current += 1;
      // A proxy's HTML 5xx: its status words, as the old page ("502 Bad Gateway").
      const msg =
        e instanceof ApiError && e.kind === UNAVAILABLE_KIND
          ? refreshMessage(e.status, '', null)
          : (e as Error)?.message || String(e);
      throw new LiveReadError(msg, fails.current);
    }
  }, []);
  const q = usePoll(LIVE_KEY, read, LIVE_POLL_MS);
  const visible = useDocumentVisible();
  const now = useNow(1000);
  const time = useHubTime();

  const updated = Math.max(0, Math.round((now - q.dataUpdatedAt) / 1000));
  const err = q.error instanceof LiveReadError ? q.error : q.error ? new LiveReadError(q.error.message, 1) : null;
  const retry = visible ? `Trying again in ${nextPollSeconds(err?.fails ?? 1)} s.` : 'Trying again when this tab is shown.';
  const from = () => {
    const t = Date.parse(q.data?.generated_at || '');
    return hhmmss(isNaN(t) ? q.dataUpdatedAt : t, time.zone);
  };

  return (
    <section className="space-y-4 p-4 md:p-6">
      <header className="space-y-1">
        <h1 className="text-xl font-semibold">Live</h1>
        <p data-live-head="" className="text-sm text-text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className={cn('h-2 w-2 rounded-full', visible && q.data ? 'bg-success' : 'bg-text-muted')}
            />
            {!visible ? 'paused while this tab is hidden' : q.data ? `updated ${updated} s ago` : 'reading…'}
          </span>{' '}
          · {SUFFIX}
        </p>
      </header>
      <div data-live-error="" aria-live="polite" className="empty:hidden">
        {err && (
          <p className="rounded-md border border-warn/60 bg-warn/10 px-3 py-2 text-sm text-warn-text">
            {q.data ? 'The page couldn’t be refreshed: ' : 'The page couldn’t be read: '}
            <Mono>{err.message}</Mono>
            {q.data ? ` (showing the last answer, from ${from()}). ` : '. '}
            {retry}
          </p>
        )}
      </div>
      {q.data ? <LiveSections v={q.data} now={now} /> : !err && <Skeleton className="h-32" />}
    </section>
  );
}
