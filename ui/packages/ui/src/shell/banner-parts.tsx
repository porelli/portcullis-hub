'use client';

/**
 * The impersonation banner's parts that make no API call (Plan 9g split
 * them out of impersonation-banner.tsx): the line, the clock, the people
 * Stop page's URL, the sign-out form helpers, and the link banner
 * (<LinkImpersonationBanner>: Stop is a link to the people Stop page, read
 * from the chrome's facts). The VPN page's bundle imports only this
 * module, so it carries no /api/session read and no stop call (its build
 * check, check-offvpn.mjs, refuses either).
 */
import * as React from 'react';
import { TriangleAlert } from 'lucide-react';
import type { SessionImpersonation } from '@portcullis/api';
import { READ_ONLY_REASON } from './session-context';
import { ChromeContext } from './chrome-context';
import { safeURL } from '../lib/safe-url';

export const MINUTE = 60 * 1000;
export const RECHECK = 20 * 1000;

/** Whole minutes left, rounded up, at least 1 while any time is left; 0 at or past the end. */
export function minutesLeft(expiresAt: string, now: number): number {
  const t = new Date(expiresAt).getTime();
  if (Number.isNaN(t)) return 0;
  const rem = t - now;
  return rem <= 0 ? 0 : Math.max(1, Math.ceil(rem / MINUTE));
}

/** "<n> min left", or "ending…" at or past the end. */
function leftText(expiresAt: string, now: number): string {
  const n = minutesLeft(expiresAt, now);
  return n > 0 ? `${n} min left` : 'ending…';
}

/** The admin's reason, or '' when there is none (then the line has no reason segment). */
export function reasonOf(imp: SessionImpersonation): string {
  return typeof imp.reason === 'string' ? imp.reason : '';
}

/** The banner line's parts, shared by bannerText and the JSX. */
export function bannerParts(imp: SessionImpersonation, now: number) {
  const reason = reasonOf(imp);
  const left = leftText(imp.expires_at, now);
  // An ended impersonation (no record left) names no administrator.
  return { target: imp.target, admin: imp.admin || 'an administrator', reason, left };
}

/** The banner's fixed line (D43), as text: what data-imp-msg reads (without the Stop button). */
export function bannerText(imp: SessionImpersonation, now: number): string {
  const { target, admin, reason, left } = bannerParts(imp, now);
  const why = reason ? ` · reason “${reason}”` : '';
  return `You are signed in as ${target} (by ${admin})${why} · ${left}`;
}

/**
 * A banner time ("since", "until") as HH:MM in the browser's own time zone
 * with that zone's short name ("14:02 CET", "13:32 UTC": the user's pick,
 * Plan 11 Task 4), or null for an empty or unreadable time (an ended
 * impersonation has no started_at). `timeZone` and `locale` are for tests.
 */
export function localHHMM(iso: string | null | undefined, timeZone?: string, locale?: string): string | null {
  if (!iso) return null;
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return null;
  const parts = new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    // Latin digits under any locale ("١٢:٣٠" in 'ar' otherwise).
    numberingSystem: 'latn',
    timeZoneName: 'short',
    ...(timeZone ? { timeZone } : {}),
  }).formatToParts(t);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
  const zone = part('timeZoneName');
  return `${part('hour')}:${part('minute')}${zone ? ` ${zone}` : ''}`;
}

/**
 * The strict-origin referrer meta, once: the people and Hub listeners answer
 * Referrer-Policy no-referrer, so a cross-origin POST would say "Origin:
 * null", which core's sign-out guard refuses. With it the POST carries this
 * page's origin (never a path or query).
 */
export function addReferrerMeta() {
  if (document.head.querySelector('meta[data-imp-referrer]')) return;
  const meta = document.createElement('meta');
  meta.name = 'referrer';
  meta.content = 'strict-origin';
  meta.setAttribute('data-imp-referrer', '');
  document.head.appendChild(meta);
}

/**
 * oauth2-proxy's sign-out, as the site bar does it: a POST form with no
 * fields (enctype text/plain), right after a strict-origin referrer meta so
 * core's sign-out guard sees this page's origin.
 */
export function submitSignOut(url: string) {
  addReferrerMeta();
  const form = document.createElement('form');
  form.method = 'post';
  form.action = url;
  form.enctype = 'text/plain';
  form.setAttribute('data-imp-signout', '');
  document.body.appendChild(form);
  form.submit();
}

const isHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

/**
 * The clock the banner counts with: it ticks on the minute of what's left,
 * and every RECHECK once it's ending. A tick at or past the end calls
 * `onEnding` (the session is asked again), except while the tab is hidden
 * (polling pauses then; the next visible tick asks). Mounting never asks:
 * the session was just read.
 */
export function useNow(expiresAt: string, onEnding: () => void): number {
  const [now, setNow] = React.useState(() => Date.now());
  const ask = React.useRef(onEnding);
  React.useEffect(() => {
    ask.current = onEnding;
  });
  React.useEffect(() => {
    const rem = new Date(expiresAt).getTime() - now;
    const wait = rem > 0 ? rem % MINUTE || MINUTE : RECHECK;
    const id = setTimeout(() => {
      const t = Date.now();
      setNow(t);
      if (minutesLeft(expiresAt, t) === 0 && !isHidden()) ask.current();
    }, wait);
    return () => clearTimeout(id);
  }, [expiresAt, now]);
  return now;
}

/**
 * The people listener's Stop page for this session's people_url (the
 * session carries it with a trailing slash; one is added if missing), or ''
 * when people_url isn't a usable absolute http(s) URL.
 */
export function peopleStopURL(peopleURL: string): string {
  const base = safeURL(peopleURL);
  if (!base) return '';
  return base.replace(/\/*$/, '/') + 'impersonation/stop/';
}

export const stopClass =
  'inline-flex shrink-0 items-center justify-center rounded border border-warn-fg px-4 font-medium hover:bg-warn-fg/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50';

export const bannerClass =
  'flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-warn bg-warn px-4 py-2 text-sm text-warn-fg';

/** The banner's line (bold target, reason, minutes left). */
export function BannerLine({ imp, now }: { imp: SessionImpersonation; now: number }) {
  const { target, admin, reason, left } = bannerParts(imp, now);
  return (
    <>
      You are signed in as <b>{target}</b> ({`by ${admin}`}){reason && <> · reason “{reason}”</>} · {left}
    </>
  );
}

/**
 * The link banner: the line, "since HH:MM <zone> · until HH:MM <zone>" (the
 * browser's zone; no "since" for an ended impersonation), the read-only note and Stop
 * as a link to the people Stop page (the Hub; the VPN page off the VPN,
 * where the stop endpoint can't be reached). `reread` asks the session
 * again once it is ending.
 */
export function LinkBannerView({
  imp,
  peopleURL,
  reread,
}: {
  imp: SessionImpersonation;
  peopleURL: string;
  reread?: () => void;
}) {
  const ask = React.useCallback(() => reread?.(), [reread]);
  const now = useNow(imp.expires_at, ask);
  const stop = peopleStopURL(peopleURL);
  const since = localHHMM(imp.started_at);
  const until = localHHMM(imp.expires_at);
  return (
    <div id="pc-imp-banner" role="alert" data-imp-text="" className={bannerClass}>
      <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span data-imp-msg="">
          <BannerLine imp={imp} now={now} />
        </span>
        {since && <span data-imp-since=""> · since {since}</span>}
        {until && <span> · until {until}</span>}
        <span className="block font-medium">{READ_ONLY_REASON}</span>
      </span>
      {!stop && (
        <span role="status" className="text-sm">
          Stop it on the people page.
        </span>
      )}
      {stop ? (
        <a id="pc-imp-stop" href={stop} className={stopClass} style={{ minHeight: 'var(--pc-touch)' }}>
          Stop
        </a>
      ) : (
        <button id="pc-imp-stop" type="button" disabled className={stopClass} style={{ minHeight: 'var(--pc-touch)' }}>
          Stop
        </button>
      )}
    </div>
  );
}

/** The link banner from the chrome's facts (ChromeContext) alone; nothing while not impersonating. */
export function LinkImpersonationBanner() {
  const chrome = React.useContext(ChromeContext);
  const imp = chrome?.impersonation;
  if (!chrome || !imp) return null;
  return <LinkBannerView imp={imp} peopleURL={chrome.peopleURL} reread={chrome.reread} />;
}
