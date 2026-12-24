'use client';

/**
 * Plan 5 Task 11: <ShareView>, the Usage page's Share view (ported from
 * web/share.js): who uses how much of each server, as donuts with a
 * legend. The server picker (more than one host), the window toggle, the
 * CPU, Memory, Disk IO and Network cards, then Storage with one card per
 * disk. A host with a why (an unreachable worker, Kubernetes) shows that
 * text in place of the CPU, memory and IO cards.
 *
 * Selection (one slice in one card) and drill-down live here: a click or
 * the first tap on a slice selects it (a row too), the same again clears
 * it; a second click on a selected app's slice, or the app's legend name,
 * opens that app's containers; Escape clears. The selection is keyed by
 * the card's title and the slice's key, never an index, so it survives a
 * poll (Review Focus 3). The colours come from colours.ts' assignSlots
 * over every donut drawn, with `sticky` kept for the page's life (the
 * page may pass its own; else this view keeps one).
 *
 * The page (Task 12) owns the reads: it passes the view of the window
 * asked for (or the last one read while that one loads), the storage view
 * (undefined: not read yet) and handles onWindow and onServer.
 */
import * as React from 'react';
import type { StorageView, UsageView } from '@portcullis/api';
import { assignSlots } from '../../lib/usage/colours';
import { ageText } from '../../lib/usage/instance';
import { diskDonut, diskTitle, disks, drill, servers, slices, type Donut, type Metric, type Slice } from '../../lib/usage/share';
import { ShareCard } from './share-card';

export type ShareWindow = 'last' | '1h';

export interface ShareViewProps {
  view: UsageView | undefined;
  /** The storage view; undefined: not read yet ("Loading…"). */
  storage: StorageView | undefined;
  window: ShareWindow;
  /** A hosts key (an unknown one reads as the primary). */
  server: string;
  onWindow: (w: ShareWindow) => void;
  onServer: (s: string) => void;
  /** The colour slots kept for the page's life (app instance → 1…7). */
  sticky?: Map<string, number>;
  /** "Now" for the storage measurement's age (tests). */
  now?: Date;
}

const METRICS: [Metric, string][] = [
  ['cpu', 'CPU'],
  ['mem', 'Memory'],
  ['io', 'Disk IO'],
  ['net', 'Network'],
];

const WINDOWS: [ShareWindow, string][] = [
  ['last', 'Last sample'],
  ['1h', '1 h average'],
];

interface Card {
  title: string;
  donut: Donut;
  disk?: StorageView['disks'][number];
}

interface Sel {
  card: string;
  key: string;
}

export function ShareView({ view, storage, window, server, onWindow, onServer, sticky, now }: ShareViewProps) {
  // One Map for this view's life (assignSlots updates it in place on each poll).
  const [ownSticky] = React.useState(() => new Map<string, number>());
  const keep = sticky ?? ownSticky;
  const [app, setApp] = React.useState('');
  const [sel, setSel] = React.useState<Sel | null>(null);
  const root = React.useRef<HTMLDivElement>(null);
  // Where focus goes after a drill ('back') or a return (the app's legend name).
  const focusNext = React.useRef<{ to: 'back' } | { to: 'app'; app: string } | null>(null);

  const hosts = view?.hosts ?? {};
  const srv = hosts[server] ? server : 'primary';
  const host = hosts[srv];
  // Another server: back to its apps, nothing selected.
  const [shownSrv, setShownSrv] = React.useState(srv);
  if (shownSrv !== srv) {
    setShownSrv(srv);
    setApp('');
    setSel(null);
  }
  const drilled = app && view ? (view.apps ?? []).find((g) => g.instance === app) : undefined;

  const { top, disksCards } = React.useMemo(() => {
    const top: Card[] = [];
    const disksCards: Card[] = [];
    if (!view) return { top, disksCards };
    if (app) {
      for (const [m, label] of METRICS) top.push({ title: label, donut: drill(view, app, m) });
      top.push({ title: 'Storage', donut: drill(view, app, 'storage', storage) });
      return { top, disksCards };
    }
    const h = view.hosts?.[srv];
    for (const [m, label] of METRICS) {
      if (h?.why && m !== 'net') continue;
      top.push({ title: label, donut: slices(view, m, srv) });
    }
    if (storage) {
      for (const k of disks(storage, srv)) {
        disksCards.push({ title: diskTitle(k, srv, view.engine?.runtime), donut: diskDonut(view, storage, k), disk: k });
      }
    }
    return { top, disksCards };
  }, [view, storage, srv, app]);

  // One assign pass over every donut drawn: an app has one colour in all of them.
  const slots = React.useMemo(() => assignSlots([...top, ...disksCards].map((c) => c.donut), keep), [top, disksCards, keep]);

  // Escape clears the selection, wherever focus is.
  React.useEffect(() => {
    if (!sel) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSel(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [sel]);

  // Keyboard users land on the next thing to do: "← All apps" in an app,
  // that app's name in the legend on the way back.
  React.useEffect(() => {
    const f = focusNext.current;
    if (!f || !root.current) return;
    focusNext.current = null;
    if (f.to === 'back') {
      root.current.querySelector<HTMLButtonElement>('button[data-share-back]')?.focus();
      return;
    }
    for (const n of root.current.querySelectorAll<HTMLButtonElement>('button[data-share-app]')) {
      if (n.getAttribute('data-share-app') === f.app) {
        n.focus();
        return;
      }
    }
    // The app has no legend name any more (gone, or folded into "More
    // apps"): the first card's heading, else the share root. Never body.
    const to = root.current.querySelector<HTMLElement>('[data-share-card] .share-title') ?? root.current;
    to.setAttribute('tabindex', '-1');
    to.focus();
  }, [app]);

  const openApp = (id: string) => {
    setSel(null);
    focusNext.current = { to: 'back' };
    setApp(id);
  };
  const back = () => {
    setSel(null);
    focusNext.current = { to: 'app', app };
    setApp('');
  };
  const select = (card: string) => (s: Slice) => {
    if (s.app && sel && sel.card === card && sel.key === s.key) {
      openApp(s.app);
      return;
    }
    setSel(sel && sel.card === card && sel.key === s.key ? null : { card, key: s.key });
  };

  const cards = (list: Card[], firstTab: boolean) => (
    <div className="share-grid">
      {list.map((c, i) => (
        <ShareCard
          key={c.title}
          title={c.title}
          donut={c.donut}
          slots={slots}
          tab={firstTab && i === 0}
          selected={sel && sel.card === c.title ? sel.key : null}
          onSelect={select(c.title)}
          onDrill={openApp}
          disk={c.disk}
        />
      ))}
    </div>
  );

  const picks = view ? servers(view) : [];
  const waiting = !!view && !!view.window && view.window !== window;

  let body: React.ReactNode;
  if (!view) {
    body = (
      <p className="share-sub" role="status">
        Loading…
      </p>
    );
  } else if (app) {
    body = drilled ? (
      <>
        <div className="share-bar">
          <button type="button" className="share-back" data-share-back onClick={back}>
            ← All apps
          </button>
          <h3 className="share-h">{(drilled.name || drilled.instance) + ' by container'}</h3>
        </div>
        {cards(top, false)}
      </>
    ) : (
      <>
        <div className="share-bar">
          <button type="button" className="share-back" data-share-back onClick={back}>
            ← All apps
          </button>
        </div>
        <p className="share-sub">This app has no figures any more.</p>
      </>
    );
  } else if (!host) {
    body = <p className="share-sub">No figures for this server.</p>;
  } else {
    body = (
      <>
        {host.why ? (
          <>
            <p className="share-warn" data-share-why>
              {host.why}
            </p>
            <p className="share-sub">
              CPU, memory and disk IO shares need the host&apos;s figures; the apps&apos; own are under By app and By container.
            </p>
          </>
        ) : null}
        {cards(top, true)}
        <h3 className="share-h">Storage</h3>
        {!storage ? (
          <p className="share-sub" role="status" data-share-wait>
            Loading…
          </p>
        ) : !disksCards.length ? (
          <p className="share-sub">Storage is not measured yet on this server (Storage → Measure now).</p>
        ) : (
          <>
            <p className="share-sub">
              {'From the last storage measurement (' + ageText(storage.measured_at, now) + '). Measure again under Storage.'}
            </p>
            {cards(disksCards, false)}
          </>
        )}
      </>
    );
  }

  return (
    <div className={'share' + (waiting ? ' share-wait' : '')} data-share ref={root}>
      <div className="share-bar">
        {picks.length > 1 ? (
          <label className="share-pick">
            Server{' '}
            <select data-share-server value={srv} onChange={(e) => onServer(e.target.value)}>
              {picks.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <span className="share-wins" role="group" aria-label="Window">
          {WINDOWS.map(([k, label]) => (
            <button
              key={k}
              type="button"
              className="share-win"
              data-share-window={k}
              aria-pressed={window === k}
              onClick={() => {
                if (k !== window) onWindow(k);
              }}
            >
              {label}
            </button>
          ))}
        </span>
      </div>
      {waiting ? (
        <p className="share-sub" role="status" data-share-wait>
          {'Reading the ' + (window === '1h' ? '1 h average' : 'last sample') + '…'}
        </p>
      ) : null}
      {body}
    </div>
  );
}
