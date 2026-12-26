'use client';

/**
 * <ImpersonationBanner>: while an admin is signed in as someone else
 * (session.impersonation), a banner at the top of every page, as the old
 * UI's web/impersonation.js (contract §5 "The impersonation banner"; the
 * mockups' IMP_BANNER, B_ENDING, B_STOPPING, B_FAIL, B_UNKNOWN):
 *
 *   You are signed in as <target> (by <admin>) · reason “<reason>” · <n> min left   [Stop]
 *
 * - at or past the end it says "ending…" and asks the Hub again every
 *   RECHECK (never a reload); it goes once the session answers none;
 * - Stop (people listener): "Stopping…" with the button off, then the
 *   answer's sign_out as a POST form (enctype text/plain, no fields:
 *   contract §5 "Sign out"); "Couldn’t stop: <reason>. Try again."; a 404
 *   is "This session has already ended.";
 * - unknown: the session read failed (the people app renders the banner
 *   outside SessionProvider's gate): a link to the Stop page;
 * - on the Hub listener Stop links to the people Stop page (the stop
 *   endpoint is people-only), with the end time (UTC) and the read-only note.
 *
 * <ImpersonationStop>: the bare /impersonation/stop/ page in every state.
 *
 * The ids pc-imp-banner and pc-imp-stop are core's e2e selectors. Every
 * server value is rendered as text.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Eye, Loader2, Power, RefreshCw, TriangleAlert } from 'lucide-react';
import { api, SessionLostError, type SessionImpersonation } from '@portcullis/api';
import { useSessionQuery, SESSION_QUERY_KEY } from './session';
import { READ_ONLY_REASON } from './session-context';
import { safeURL } from '../lib/safe-url';
import { BrandMark } from '../brand-mark';

const MINUTE = 60 * 1000;
const RECHECK = 20 * 1000;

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
function reasonOf(imp: SessionImpersonation): string {
  return typeof imp.reason === 'string' ? imp.reason : '';
}

/** The banner line's parts, shared by bannerText and the JSX. */
function bannerParts(imp: SessionImpersonation, now: number) {
  const reason = reasonOf(imp);
  const left = leftText(imp.expires_at, now);
  return { target: imp.target, admin: imp.admin, reason, left };
}

/** The banner's fixed line (D43), as text: what data-imp-msg reads (without the Stop button). */
export function bannerText(imp: SessionImpersonation, now: number): string {
  const { target, admin, reason, left } = bannerParts(imp, now);
  const why = reason ? ` · reason “${reason}”` : '';
  return `You are signed in as ${target} (by ${admin})${why} · ${left}`;
}

/** The end time as HH:MM UTC (impersonation times are UTC: notes ambiguity 7), or null. */
function untilText(expiresAt: string): string | null {
  const t = new Date(expiresAt);
  if (Number.isNaN(t.getTime())) return null;
  return `${t.toISOString().slice(11, 16)} UTC`;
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

function errorMessage(error: unknown, status: number): string {
  if (error && typeof error === 'object' && 'error' in error && typeof error.error === 'string' && error.error) {
    return error.error;
  }
  return `HTTP ${status}`;
}

const isHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

/**
 * The clock the banner counts with: it ticks on the minute of what's left,
 * and every RECHECK once it's ending. A tick at or past the end calls
 * `onEnding` (the session is asked again), except while the tab is hidden
 * (polling pauses then; the next visible tick asks). Mounting never asks:
 * the session was just read.
 */
function useNow(expiresAt: string, onEnding: () => void): number {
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
 * What a Stop came to:
 * - 'signed-out': stopped, and the answer's sign_out is being posted;
 * - 'ended': nothing running any more and no sign-out posted: `already`
 *   when the Hub answered 404 (expired, stopped elsewhere, switched off),
 *   else it stopped but its sign_out wasn't a usable https URL;
 * - 'failed': not stopped, with the reason (text, for "Couldn’t stop: …").
 */
export type StopOutcome =
  { outcome: 'signed-out' } | { outcome: 'ended'; already: boolean } | { outcome: 'failed'; reason: string };

/**
 * The Stop action of the people listener: POST /api/me/impersonation/stop
 * (a people-only route), then the answer's sign_out as a POST form. Shared
 * by the banner, the people Stop page and the people Sign out.
 *
 * stop() resolves to the outcome; the caller decides what 'ended' does. It
 * resolves to null while a stop is already running, and never resolves on
 * a lost session (the client is reloading the page). `busy` and `message`
 * ("Stopping…", "This session has already ended.", "Couldn’t stop: …"; ''
 * after a stop with nothing to post) are for the banner and the Stop page.
 */
export function useStopImpersonation() {
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState('');
  const running = React.useRef(false);

  async function stop(): Promise<StopOutcome | null> {
    if (running.current) return null;
    running.current = true;
    setBusy(true);
    setMessage('Stopping…');
    const failed = (reason: string): StopOutcome => {
      running.current = false;
      setBusy(false);
      setMessage(`Couldn’t stop: ${reason}. Try again.`);
      return { outcome: 'failed', reason };
    };
    let res;
    try {
      res = await api.POST('/api/me/impersonation/stop', { body: {} });
    } catch (err) {
      if (err instanceof SessionLostError) return new Promise<never>(() => {}); // the client is reloading
      return failed(err instanceof Error ? err.message : 'the Hub didn’t answer');
    }
    const status = res.response.status;
    if (status === 404) {
      running.current = false;
      setBusy(false);
      setMessage('This session has already ended.');
      return { outcome: 'ended', already: true };
    }
    if (!res.response.ok) return failed(errorMessage(res.error, status));
    const data: unknown = res.data;
    const out = safeURL(data && typeof data === 'object' && 'sign_out' in data ? data.sign_out : '');
    if (out) {
      submitSignOut(out);
      return { outcome: 'signed-out' };
    }
    // Stopped, but nothing to post: no "Stopping…" left over an enabled button.
    running.current = false;
    setBusy(false);
    setMessage('');
    return { outcome: 'ended', already: false };
  }

  return { stop, busy, message };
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

const stopClass =
  'inline-flex shrink-0 items-center justify-center rounded border border-warn-fg px-4 font-medium hover:bg-warn-fg/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50';

const bannerClass =
  'flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-warn bg-warn px-4 py-2 text-sm text-warn-fg';

/** A failed read's reason, as text ("the Hub didn’t answer" without one). */
function readReason(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'the Hub didn’t answer';
}

/**
 * The banner. It reads useSessionQuery() (not useSession), so it can sit
 * outside SessionProvider's gate (the people app's AppProviders slot) and
 * draw the unknown state when the session read fails. A lost session is
 * not unknown (the client is reloading the page).
 */
export function ImpersonationBanner() {
  const query = useSessionQuery();
  const session = query.data;
  if (session) {
    const imp = session.impersonation;
    if (!imp) return null;
    return <Banner imp={imp} listener={session.listener} peopleURL={session.people_url} />;
  }
  if (query.isError && !(query.error instanceof SessionLostError)) {
    return (
      <div id="pc-imp-banner" role="alert" data-imp-text="" className={bannerClass}>
        <Eye className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span data-imp-msg="" className="min-w-0 flex-1">
          Couldn’t check whether you’re signed in as someone else —{' '}
          <a href="/impersonation/stop/" className="font-medium underline underline-offset-2">
            Stop
          </a>
        </span>
      </div>
    );
  }
  return null;
}

function Banner({
  imp,
  listener,
  peopleURL,
}: {
  imp: SessionImpersonation;
  listener: 'hub' | 'people';
  peopleURL: string;
}) {
  const queryClient = useQueryClient();
  const reread = React.useCallback(
    () => void queryClient.invalidateQueries({ queryKey: SESSION_QUERY_KEY }),
    [queryClient]
  );
  // Ending: ask the Hub again on each RECHECK tick; the banner goes when it answers none.
  const now = useNow(imp.expires_at, reread);
  const { stop, busy, message } = useStopImpersonation();
  // What the last Stop came to (from its outcome, never from the message's text).
  const [outcome, setOutcome] = React.useState<'failed' | 'ended' | null>(null);
  const ended = outcome === 'ended';

  async function onStop() {
    setOutcome(null);
    const r = await stop();
    if (r?.outcome === 'failed') setOutcome('failed');
    if (r?.outcome !== 'ended') return;
    // Nothing runs any more: ask the session once (never a reload). On a 404
    // the line says so; the banner goes when the Hub answers none.
    if (r.already) setOutcome('ended');
    reread();
  }

  const { target, admin, reason, left } = bannerParts(imp, now);
  const line = (
    <>
      You are signed in as <b>{target}</b> ({`by ${admin}`}){reason && <> · reason “{reason}”</>} · {left}
    </>
  );

  if (listener === 'hub') {
    // The stop endpoint is a people-listener route: on the Hub, Stop goes to the people Stop page.
    const hubStop = peopleStopURL(peopleURL);
    const until = untilText(imp.expires_at);
    return (
      <div id="pc-imp-banner" role="alert" data-imp-text="" className={bannerClass}>
        <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span data-imp-msg="">{line}</span>
          {until && <span> · until {until}</span>}
          <span className="block font-medium">{READ_ONLY_REASON}</span>
        </span>
        {!hubStop && (
          <span role="status" className="text-sm">
            Stop it on the people page.
          </span>
        )}
        {hubStop ? (
          <a id="pc-imp-stop" href={hubStop} className={stopClass} style={{ minHeight: 'var(--pc-touch)' }}>
            Stop
          </a>
        ) : (
          <button
            id="pc-imp-stop"
            type="button"
            disabled
            className={stopClass}
            style={{ minHeight: 'var(--pc-touch)' }}
          >
            Stop
          </button>
        )}
      </div>
    );
  }

  // The people listener: the line, or what Stop came to, then Stop.
  const shown = busy || outcome !== null ? message : '';
  return (
    <div id="pc-imp-banner" role="alert" data-imp-text="" className={bannerClass}>
      <Eye className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span data-imp-msg="" className="min-w-0 flex-1">
        {shown || line}
      </span>
      {!ended && (
        <button
          id="pc-imp-stop"
          type="button"
          data-imp-act="stop"
          onClick={() => void onStop()}
          disabled={busy}
          className={stopClass}
          style={{ minHeight: 'var(--pc-touch)' }}
        >
          Stop
        </button>
      )}
    </div>
  );
}

const DOMAIN_RE = /^[a-z0-9.-]+$/;

function PortalLink({ domain }: { domain: string }) {
  if (!DOMAIN_RE.test(domain)) return null;
  return (
    <p>
      <a href={`https://${domain}/`} data-site="portal" className="text-link underline underline-offset-2">
        Back to the portal
      </a>
    </p>
  );
}

/**
 * The people listener's bare Stop page (/impersonation/stop/: the Hub
 * banner's Stop links here), as the old impersonation-stop.html and the
 * mockups' stop_page: checking, stop, stopping, ended, nothing, failed.
 * It reads useSessionQuery(): SessionProvider renders this path ungated, so
 * the page draws "Checking…" and the failed read itself. No shell, no banner.
 */
export function ImpersonationStop() {
  const query = useSessionQuery();
  const { stop, busy, message } = useStopImpersonation();
  const [ended, setEnded] = React.useState(false);
  const session = query.data;
  const domain = session?.domain ?? '';
  const imp = session?.impersonation ?? null;

  async function onStop() {
    const r = await stop();
    if (r?.outcome !== 'ended') return;
    if (r.already) setEnded(true);
    else void query.refetch(); // stopped without a usable sign_out: the page shows what's left
  }

  let card: React.ReactNode;
  if (ended) {
    card = (
      <>
        <p data-imp-stop-status="" role="status">
          This session has already ended.
        </p>
        <PortalLink domain={domain} />
      </>
    );
  } else if (session && imp) {
    card = (
      <>
        <p>
          You are signed in as <b>{imp.target}</b> ({`by ${imp.admin}`})
          {reasonOf(imp) && <>, reason “{reasonOf(imp)}”</>}. Stopping signs this browser out; then sign in again as
          yourself.
        </p>
        <div>
          <button
            type="button"
            data-imp-act="stop-page"
            onClick={() => void onStop()}
            disabled={busy}
            className="inline-flex items-center justify-center gap-2 rounded bg-danger px-4 font-medium text-danger-fg hover:bg-danger/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50"
            style={{ minHeight: 'var(--pc-touch)' }}
          >
            {busy ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
            ) : (
              <Power className="h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <span>Stop signing in as {imp.target}</span>
          </button>
        </div>
        <p data-imp-stop-status="" role="status" className="text-sm text-text-muted">
          {message}
        </p>
      </>
    );
  } else if (session) {
    card = (
      <>
        <p data-imp-nothing="">Nothing to stop: this browser isn’t signed in as someone else.</p>
        <PortalLink domain={domain} />
      </>
    );
  } else if (query.isError && !query.isFetching && !(query.error instanceof SessionLostError)) {
    card = (
      <>
        <p role="alert" className="rounded-md border border-warn/60 p-3 text-sm text-warn-text">
          {`Couldn’t check whether this browser is signed in as someone else: ${readReason(query.error)}.`}
        </p>
        <div>
          <button
            type="button"
            data-imp-act="retry"
            onClick={() => void query.refetch()}
            className="inline-flex items-center justify-center gap-2 rounded border border-border px-4 font-medium hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
            style={{ minHeight: 'var(--pc-touch)' }}
          >
            <RefreshCw className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Try again</span>
          </button>
        </div>
      </>
    );
  } else {
    card = (
      <p role="status" className="text-sm text-text-muted">
        Checking…
      </p>
    );
  }

  return (
    <main id="imp-stop" className="min-h-screen bg-bg text-text">
      <div data-imp-stop-body="" data-domain={domain} className="mx-auto flex max-w-md flex-col gap-4 p-4 md:p-6">
        <h1 className="flex items-center gap-3 text-xl font-semibold">
          <BrandMark className="h-7 w-7 shrink-0" />
          Stop signing in as someone else
        </h1>
        <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">{card}</section>
      </div>
    </main>
  );
}
