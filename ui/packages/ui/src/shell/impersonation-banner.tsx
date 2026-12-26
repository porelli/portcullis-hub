'use client';

/**
 * <ImpersonationBanner>: while an admin is signed in as someone else
 * (session.impersonation), a banner at the top of every page, as the old
 * UI's web/impersonation.js (contract §5 "The impersonation banner"):
 *
 *   You are signed in as <target> (by <admin>) · <n> min left · until <time>
 *   Read-only while impersonating                                   [Stop]
 *
 * The ids pc-imp-banner and pc-imp-stop are core's e2e selectors. Stop POSTs
 * /api/me/impersonation/stop, then submits the answer's sign_out as a POST
 * form (enctype text/plain, no fields: contract §5 "Sign out"). Every server
 * value is rendered as text.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { TriangleAlert } from 'lucide-react';
import { api, SessionLostError, type SessionImpersonation } from '@portcullis/api';
import { useSession, SESSION_QUERY_KEY } from './session';
import { READ_ONLY_REASON } from './session-context';
import { safeURL } from '../lib/safe-url';

const MINUTE = 60 * 1000;
const RECHECK = 20 * 1000;

/** Whole minutes left, rounded up, at least 1 while any time is left; 0 at or past the end. */
export function minutesLeft(expiresAt: string, now: number): number {
  const t = new Date(expiresAt).getTime();
  if (Number.isNaN(t)) return 0;
  const rem = t - now;
  return rem <= 0 ? 0 : Math.max(1, Math.ceil(rem / MINUTE));
}

/** The banner's fixed line (without the Stop button and the end time). */
export function bannerText(imp: SessionImpersonation, now: number): string {
  const n = minutesLeft(imp.expires_at, now);
  return `You are signed in as ${imp.target} (by ${imp.admin}) · ${n > 0 ? `${n} min left` : 'ending…'}`;
}

function untilText(expiresAt: string): string | null {
  const t = new Date(expiresAt);
  if (Number.isNaN(t.getTime())) return null;
  return t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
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

function useNow(expiresAt: string): number {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const rem = new Date(expiresAt).getTime() - now;
    // On the minute of what's left; every RECHECK once it's ending.
    const wait = rem > 0 ? rem % MINUTE || MINUTE : RECHECK;
    const id = setTimeout(() => setNow(Date.now()), wait);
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
 * - 'failed': not stopped, with the reason (text, for "Couldn't stop: …").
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
 * ("Stopping…", "This session has already ended.", "Couldn't stop: …") are
 * for the banner and the Stop page.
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
      setMessage(`Couldn't stop: ${reason}. Try again.`);
      return { outcome: 'failed', reason };
    };
    let res;
    try {
      res = await api.POST('/api/me/impersonation/stop', { body: {} });
    } catch (err) {
      if (err instanceof SessionLostError) return new Promise<never>(() => {}); // the client is reloading
      return failed(err instanceof Error ? err.message : "the Hub didn't answer");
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
    running.current = false;
    setBusy(false);
    return { outcome: 'ended', already: false };
  }

  return { stop, busy, message };
}

/** The banner's and the Stop page's Stop: on 'ended', the page reloads (Task 4 rebuilds these). */
function useStopAndReload() {
  const s = useStopImpersonation();
  async function stop() {
    const r = await s.stop();
    if (r?.outcome === 'ended') location.reload();
  }
  return { ...s, stop };
}

/**
 * The people listener's Stop page for this session's people_url (the
 * session carries it with a trailing slash; one is added if missing), or ''
 * when people_url isn't a usable absolute http(s) URL.
 */
export function peopleStopURL(peopleURL: string): string {
  const base = safeURL(peopleURL);
  if (!base) return '';
  return base.replace(/\/*$/, '/') + 'impersonation/stop';
}

const stopClass =
  'inline-flex items-center justify-center rounded border border-warn-fg px-4 font-medium hover:bg-warn-fg/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50';

export function ImpersonationBanner() {
  const session = useSession();
  const imp = session.impersonation;
  if (!imp) return null;
  return <Banner imp={imp} listener={session.listener} peopleURL={session.people_url} />;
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
  const now = useNow(imp.expires_at);
  const { stop, busy, message } = useStopAndReload();
  const ending = minutesLeft(imp.expires_at, now) === 0;
  const until = untilText(imp.expires_at);

  // Ending: ask the Hub again (each RECHECK tick); the banner goes when it answers none.
  React.useEffect(() => {
    if (ending) void queryClient.invalidateQueries({ queryKey: SESSION_QUERY_KEY });
  }, [ending, now, queryClient]);

  // The stop endpoint is a people-listener route: on the Hub, Stop goes to the people Stop page.
  const hubStop = listener === 'hub' ? peopleStopURL(peopleURL) : '';

  return (
    <div
      id="pc-imp-banner"
      role="alert"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-warn bg-warn px-4 py-2 text-sm text-warn-fg"
    >
      <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span data-imp-text="">{bannerText(imp, now)}</span>
        {until && <span> · until {until}</span>}
        <span className="block font-medium">{READ_ONLY_REASON}</span>
      </span>
      <span role="status" className="text-sm">
        {listener === 'hub' && !hubStop ? 'Stop it on the people page.' : message}
      </span>
      {listener === 'people' ? (
        <button
          id="pc-imp-stop"
          type="button"
          onClick={() => void stop()}
          disabled={busy}
          className={stopClass}
          style={{ minHeight: 'var(--pc-touch)' }}
        >
          Stop
        </button>
      ) : hubStop ? (
        <a id="pc-imp-stop" href={hubStop} className={stopClass} style={{ minHeight: 'var(--pc-touch)' }}>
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

/**
 * The people listener's Stop page (/impersonation/stop: the Hub banner's
 * Stop links here), as the old impersonation-stop.html: "Stop signing in
 * as <person>", or "Nothing to stop".
 */
export function ImpersonationStop() {
  const session = useSession();
  const imp = session.impersonation;
  const { stop, busy, message } = useStopAndReload();
  return (
    <section id="imp-stop" className="mx-auto flex max-w-md flex-col gap-4 p-4 md:p-6">
      {imp ? (
        <>
          <h1 className="text-xl font-semibold">Stop signing in as {imp.target}</h1>
          <p className="text-text-muted">
            You are signed in as {imp.target} (by {imp.admin}). Stopping signs this browser out.
          </p>
          <div>
            <button
              type="button"
              onClick={() => void stop()}
              disabled={busy}
              className="inline-flex items-center justify-center rounded bg-danger px-4 font-medium text-danger-fg hover:bg-danger/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50"
              style={{ minHeight: 'var(--pc-touch)' }}
            >
              Stop
            </button>
          </div>
          <p role="status" className="text-sm">
            {message}
          </p>
        </>
      ) : (
        <>
          <h1 className="text-xl font-semibold">Nothing to stop</h1>
          <p className="text-text-muted">This browser isn&apos;t signed in as someone else.</p>
        </>
      )}
    </section>
  );
}
