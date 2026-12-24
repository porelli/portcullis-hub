'use client';

/**
 * Plan 5 Task 12: <UsagePage>, /usage/ (the old #usage tab: web/usage.js
 * render, bind, navHtml, refresh; usage.html). GET /api/usage every 15 s
 * while the page is shown (usePoll pauses while hidden); Share and Storage
 * also read GET /api/usage/storage.
 *
 * - ?view=share|apps|containers|storage, Share by default (the user's
 *   ruling); a view tab (data-usage-view, aria-pressed) sets it with
 *   history.replaceState. The old #usage/<view> lands here through
 *   @portcullis/routes' legacy table.
 * - The header: "Usage", "sampled <n> s ago · every 15 s while this page
 *   is shown", the CSV menu (apps.csv, containers.csv, storage.csv) and
 *   "History in Grafana ↗" (session.metrics_url, only while Prometheus
 *   scrapes the Hub: metrics_scraped).
 * - <UsageHead> for the picked server (Share's picker; the primary on the
 *   other views).
 * - Review Focus 4: the window applies to Share only, and it is part of
 *   the query key (['usage', window]). Leaving Share while it is on 1 h
 *   reads the last sample: the other views show only a `last` reply, or
 *   "Loading…" while none is there, never the hour's figures. A reply
 *   overtaken by a window switch lands under its own key only. While its
 *   own window loads, Share gets the last view read, which it marks as
 *   waiting ("Reading the 1 h average…").
 */
import * as React from 'react';
import type { StorageView, UsageView } from '@portcullis/api';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  cn,
  useQueryParam,
  useSession,
} from '@portcullis/ui';
import { useNow } from '../../lib/time/hub-time';
import { ageText } from '../../lib/usage/instance';
import { useUsageStorage, useUsageView } from '../../lib/usage/queries';
import { ByApp } from './by-app';
import { ByContainer } from './by-container';
import { ShareView, type ShareWindow } from './share-view';
import { UsageHead } from './usage-head';

export type UsageViewKey = 'share' | 'apps' | 'containers' | 'storage';

export const VIEWS: [UsageViewKey, string][] = [
  ['share', 'Share'],
  ['apps', 'By app'],
  ['containers', 'By container'],
  ['storage', 'Storage'],
];

const CSV: [string, string][] = [
  ['apps', 'apps.csv'],
  ['containers', 'containers.csv'],
  ['storage', 'storage.csv'],
];

export function parseView(v: string | null): UsageViewKey {
  return VIEWS.some(([k]) => k === v) ? (v as UsageViewKey) : 'share';
}

const BTN = 'inline-flex min-h-[var(--pc-touch)] items-center justify-center rounded border border-border bg-surface px-3 text-sm font-medium hover:bg-surface-2';

/**
 * The Storage view's slot (ruling R2): Task 13's <StorageView> replaces
 * this, mounted at the single `view === 'storage'` seam below.
 */
function StorageSlot({ storage }: { storage: StorageView | undefined }) {
  return (
    <section data-usage-storage="" aria-label="Storage" className="text-sm text-text-muted">
      {!storage ? <p role="status">Loading…</p> : <p>The Storage view is not drawn yet.</p>}
    </section>
  );
}

function CsvMenu() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className={BTN}>
          CSV
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {CSV.map(([k, label]) => (
          <DropdownMenuItem key={k} asChild>
            <a href={'/api/usage/export.csv?view=' + k} download>
              {label}
            </a>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function UsagePage() {
  const param = useQueryParam('view');
  const session = useSession();
  const [view, setView] = React.useState<UsageViewKey>(() => parseView(param));
  const [win, setWin] = React.useState<ShareWindow>('last');
  const [server, setServer] = React.useState('primary');
  // The colour slots, kept for the page's life (across view switches).
  const [sticky] = React.useState(() => new Map<string, number>());

  const share = view === 'share';
  const asked: ShareWindow = share ? win : 'last';
  const q = useUsageView(asked);
  const storageQ = useUsageStorage({ enabled: share || view === 'storage' });
  const now = useNow(1000);

  // The reply for the window asked for; a `last` view must be a last sample.
  const data = q.data && (q.data.window || 'last') === asked ? q.data : undefined;
  // The last view read, which only Share may show (marked waiting) while its window loads.
  // (State set while rendering, React's derived-state pattern: no ref read in render.)
  const [lastRead, setLastRead] = React.useState<UsageView | undefined>(undefined);
  if (data && data !== lastRead) setLastRead(data);
  const shown: UsageView | undefined = data ?? (share ? lastRead : undefined);

  const pick = (k: UsageViewKey) => {
    if (k === view) return;
    setView(k);
    const u = new URL(window.location.href);
    u.searchParams.set('view', k);
    window.history.replaceState(window.history.state, '', u.pathname + u.search + u.hash);
  };

  // Only an https: URL is a link (never javascript:, http: or a scheme-relative one).
  const metrics = shown?.metrics_scraped && /^https:\/\//.test(session.metrics_url || '') ? session.metrics_url : '';
  const age = shown ? 'sampled ' + ageText(shown.sampled_at, new Date(now)) : 'reading…';
  const err = q.error ? "Usage can't be read: " + (q.error.message || 'failed') : '';

  let body: React.ReactNode;
  if (share) {
    body = (
      <div data-usage-share="">
        <ShareView
          view={shown}
          storage={storageQ.data}
          window={win}
          server={server}
          onWindow={setWin}
          onServer={setServer}
          sticky={sticky}
          now={new Date(now)}
        />
      </div>
    );
  } else if (view === 'storage') {
    body = <StorageSlot storage={storageQ.data} />;
  } else if (!shown) {
    body = err ? null : (
      <p role="status" className="text-sm text-text-muted">
        Loading…
      </p>
    );
  } else if (view === 'apps') {
    body = <ByApp view={shown} />;
  } else {
    body = <ByContainer view={shown} />;
  }

  return (
    <section className="min-w-0 space-y-4 p-4 md:p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h1 className="text-xl font-semibold">Usage</h1>
          <p data-usage-status="" className="text-sm text-text-muted">
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className={cn('h-2 w-2 rounded-full', shown && !shown.stale ? 'bg-success' : 'bg-text-muted')} />
              {age}
            </span>
            {' · every 15 s while this page is shown'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <CsvMenu />
          {metrics ? (
            <a className={BTN} href={metrics} target="_blank" rel="noopener">
              History in Grafana ↗
            </a>
          ) : null}
        </div>
      </header>
      <div role="group" aria-label="Usage views" className="flex flex-wrap gap-1 border-b border-border">
        {VIEWS.map(([k, label]) => (
          <button
            key={k}
            type="button"
            data-usage-view={k}
            aria-pressed={view === k}
            onClick={() => pick(k)}
            className={cn(
              '-mb-px min-h-[var(--pc-touch)] border-b-2 px-3 text-sm font-medium',
              view === k ? 'border-accent text-text' : 'border-transparent text-text-muted hover:text-text'
            )}
          >
            {label}
          </button>
        ))}
      </div>
      {err ? (
        <p role="alert" className="text-sm text-danger-text">
          {shown ? err + ' (showing the last figures)' : err}
        </p>
      ) : null}
      {shown ? <UsageHead view={shown} server={share ? server : 'primary'} /> : null}
      <h2 className="sr-only">{VIEWS.find(([k]) => k === view)![1]}</h2>
      <div data-usage-body="" className="min-w-0">
        {body}
      </div>
    </section>
  );
}
