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
import { Eye, Loader2, Power, RefreshCw } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { api, SessionLostError, type SessionImpersonation } from '@portcullis/api';
import { useSessionQuery, SESSION_QUERY_KEY } from './session';
import { BrandMark } from '../brand-mark';
import { safeURL } from '../lib/safe-url';
import {
  BannerLine,
  LinkBannerView,
  LinkImpersonationBanner,
  bannerClass,
  reasonOf,
  stopClass,
  submitSignOut,
  useNow,
} from './banner-parts';

// The parts with no API call live in banner-parts.tsx (the VPN page's bundle uses only those).
export {
  minutesLeft,
  bannerText,
  addReferrerMeta,
  submitSignOut,
  peopleStopURL,
  LinkImpersonationBanner,
} from './banner-parts';

function errorMessage(error: unknown, status: number): string {
  if (error && typeof error === 'object' && 'error' in error && typeof error.error === 'string' && error.error) {
    return error.error;
  }
  return `HTTP ${status}`;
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

/** A failed read's reason, as text ("the Hub didn’t answer" without one). */
function readReason(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'the Hub didn’t answer';
}

export interface ImpersonationBannerProps {
  /**
   * 'link': Stop is a link to the people Stop page (as on the Hub), read
   * from the chrome's facts (ChromeContext) and never from /api/session
   * (LinkImpersonationBanner; the VPN page imports that one directly, so
   * its bundle has no stop call). It must sit below the provider of those
   * facts. Default: the session's listener decides (people POSTs the stop,
   * the Hub links).
   */
  stop?: 'post' | 'link';
}

/**
 * The banner. By default it reads useSessionQuery() (not useSession), so it
 * can sit outside SessionProvider's gate (the people app's AppProviders
 * slot) and draw the unknown state when the session read fails. A lost
 * session is not unknown (the client is reloading the page).
 */
export function ImpersonationBanner({ stop }: ImpersonationBannerProps = {}) {
  if (stop === 'link') return <LinkImpersonationBanner />;
  return <SessionBanner />;
}

function SessionBanner() {
  const query = useSessionQuery();
  const queryClient = useQueryClient();
  const reread = React.useCallback(
    () => void queryClient.invalidateQueries({ queryKey: SESSION_QUERY_KEY }),
    [queryClient]
  );
  const session = query.data;
  if (session) {
    const imp = session.impersonation;
    if (!imp) return null;
    // The stop endpoint is a people-listener route: on the Hub, Stop goes to the people Stop page.
    if (session.listener === 'hub') return <LinkBannerView imp={imp} peopleURL={session.people_url} reread={reread} />;
    return <PostBanner imp={imp} reread={reread} />;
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

/** The people listener's banner: the line, or what Stop came to, then Stop (the POST). */
function PostBanner({ imp, reread }: { imp: SessionImpersonation; reread: () => void }) {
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

  const shown = busy || outcome !== null ? message : '';
  return (
    <div id="pc-imp-banner" role="alert" data-imp-text="" className={bannerClass}>
      <Eye className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span data-imp-msg="" className="min-w-0 flex-1">
        {shown || <BannerLine imp={imp} now={now} />}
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
