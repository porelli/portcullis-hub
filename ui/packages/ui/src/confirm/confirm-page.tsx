'use client';

/**
 * <ConfirmPage>: an AI action's confirmation (contract §15.6), the page an
 * AI client's link opens on the listener that made it. Both apps render it
 * at /confirm/?id=<id> (the Hub answers /confirm/<id> with a 303 there), in
 * AppShell's focused layout (no sidebar).
 *
 * It reads GET /api/me/confirmations/{id} once (no polling). A 404 (an
 * unknown id, someone else's, the other listener's) and an id outside ID_RE
 * (no request) are the same "No such confirmation" page, never saying which.
 *
 * The ids and data-* attributes are core's e2e selectors (plan 8 Global
 * Constraints), each once per page: #confirm (data-id, data-state,
 * data-typed, data-authorize-url, data-client-id, data-redirect-uri,
 * data-pc-method, data-refusal), #cf-args, #cf-decide, #cf-state-text and
 * #cf-status. #cf-decide is always rendered (ruling R1): the decide form
 * (DecideCard: #cf-typed, #cf-approve, #cf-decline) while pending, else
 * #cf-state-text; #cf-status (DecideCard's messages) always inside it. The
 * decision's answer is the page's state from then on (data-state included).
 *
 * The arguments are shown as one text node, pretty-printed without parsing
 * (prettyJSONText: every hidden character stays its \uXXXX text). Every
 * server value is rendered as text.
 */
import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { CircleCheck, CircleX, Clock, Info, Loader2, Lock, SearchX } from 'lucide-react';
import {
  api,
  unwrap,
  ApiError,
  isReloading,
  ReloadRefusedError,
  type ConfirmationView,
  type Session,
} from '@portcullis/api';
import { Button } from '../button';
import { Mono } from '../mono';
import { Skeleton } from '../skeleton';
import { cn } from '../lib/utils';
import { formatHubDateTimeSeconds } from '../lib/hub-time';
import { useQueryParam } from '../shell/query-param';
import { useSession } from '../shell/session';
import { ID_RE, finalWords, relativeIn } from './confirm-model';
import { prettyJSONText } from './pretty-json';
import { DecideCard, type DecideTone } from './decide-card';

/** The host of a listener's base URL ("hub.example.org"), or the URL as given. */
function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** This listener's host: the pill, and the not-found sentence's address. */
function listenerHost(session: Session): string {
  return hostOf(session.listener === 'people' ? session.people_url : session.hub_url);
}

class NotFoundError extends Error {}

async function readConfirmation(id: string): Promise<ConfirmationView> {
  try {
    return await unwrap<ConfirmationView>(
      await api.GET('/api/me/confirmations/{id}', { params: { path: { id } } })
    );
  } catch (e) {
    // The 404 is the only not-found signal, whatever the reason.
    if (e instanceof ApiError && e.status === 404) throw new NotFoundError('not found');
    throw e;
  }
}

const card = 'rounded-lg border border-border bg-surface p-4 md:p-5';
const page = 'mx-auto flex w-full max-w-3xl flex-col gap-3 p-4 md:p-8';

export function ConfirmPage() {
  // useSearchParams needs a Suspense boundary under the static export.
  return (
    <React.Suspense fallback={<Loading />}>
      <ConfirmRoute />
    </React.Suspense>
  );
}

function Loading() {
  return (
    <div className={page} role="status" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-8 w-2/3" />
      <Skeleton className="h-40 w-full" />
    </div>
  );
}

function ConfirmRoute() {
  const raw = useQueryParam('id');
  const id = raw && ID_RE.test(raw) ? raw : null;
  if (!id) return <NoSuchConfirmation />;
  return <ConfirmRead id={id} />;
}

function ConfirmRead({ id }: { id: string }) {
  const query = useQuery({
    queryKey: ['confirmation', id],
    queryFn: () => readConfirmation(id),
    retry: false,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  if (query.data) return <ConfirmView view={query.data} />;
  if (query.error instanceof NotFoundError) return <NoSuchConfirmation />;
  if (query.isError && !isReloading(query.error)) {
    // The client refused to reload: only a reload from the user's click helps.
    const refused = query.error instanceof ReloadRefusedError;
    return (
      <div className={page}>
        <div role="alert" className={cn(card, 'flex flex-col items-start gap-3')}>
          {refused ? (
            <p>{query.error.message}</p>
          ) : (
            <p>
              Couldn’t load this confirmation
              {query.error instanceof Error && query.error.message ? `: ${query.error.message.slice(0, 300)}` : ''}.
              Check your connection and try again.
            </p>
          )}
          <Button
            type="button"
            variant="outline"
            onClick={refused ? () => location.reload() : () => void query.refetch()}
            disabled={query.isFetching}
          >
            Retry
          </Button>
        </div>
      </div>
    );
  }
  return <Loading />;
}

function NoSuchConfirmation() {
  const session = useSession();
  const people = hostOf(session.people_url);
  const hub = hostOf(session.hub_url);
  return (
    <div className={page}>
      <div className="flex flex-col items-center gap-2 p-8 text-center">
        <SearchX className="h-8 w-8 text-text-muted" aria-hidden="true" />
        <h1 className="text-xl font-semibold">No such confirmation</h1>
        <p className="max-w-prose text-text-muted">
          {`It doesn’t exist, it’s someone else’s, or it was made on the other address (${people} and ${hub} each show only their own).`}
        </p>
      </div>
    </div>
  );
}

function ConfirmView({ view }: { view: ConfirmationView }) {
  const session = useSession();
  const zone = session.time_zone || 'UTC';
  // "(in 9 min)": computed once at load; the Hub judges expiry.
  const [loadedAt] = React.useState(() => Date.now());
  const fa = view.fresh_auth;
  const args = React.useMemo(() => prettyJSONText(view.arguments), [view.arguments]);
  // The decision's answer replaces the read's state (DecideCard's onDone).
  const [state, setState] = React.useState<string>(view.state);
  const [status, setStatus] = React.useState<{ text: string; tone: DecideTone }>({ text: '', tone: '' });
  const onStatus = React.useCallback((text: string, tone: DecideTone) => setStatus({ text, tone }), []);
  const rel = relativeIn(view.expires, loadedAt);

  return (
    <div
      id="confirm"
      className={page}
      data-id={view.id}
      data-state={state}
      data-typed={view.typed}
      data-authorize-url={fa?.authorize_url ?? ''}
      data-client-id={fa?.client_id ?? ''}
      data-redirect-uri={fa?.redirect_uri ?? ''}
      data-pc-method={fa?.pc_method ?? ''}
      data-refusal={fa?.refusal ?? ''}
    >
      <div>
        <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border px-2.5 py-0.5 font-mono text-xs text-text-muted">
          <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span className="min-w-0 [overflow-wrap:anywhere]">{listenerHost(session)}</span>
        </span>
      </div>
      <div>
        <h1 className="text-xl font-semibold md:text-2xl">Confirm an AI action</h1>
        <p className="mt-1 text-sm text-text-muted">
          An AI client asked to do this as you. Nothing happens unless you approve it here.
        </p>
      </div>

      <section className={card} aria-label="The request">
        <dl className="grid grid-cols-1 gap-x-4 text-sm sm:grid-cols-[max-content_minmax(0,1fr)] sm:gap-y-1.5">
          <dt className="text-text-muted">Action</dt>
          <dd className="mb-2 min-w-0 [overflow-wrap:anywhere] sm:mb-0">
            <Mono>{view.tool}</Mono>
          </dd>
          <dt className="text-text-muted">Target</dt>
          <dd className="mb-2 min-w-0 [overflow-wrap:anywhere] sm:mb-0">{view.target}</dd>
          <dt className="text-text-muted">Requested by</dt>
          <dd className="mb-2 min-w-0 [overflow-wrap:anywhere] sm:mb-0">
            <Mono>{view.client}</Mono> at{' '}
            <time dateTime={view.created}>{formatHubDateTimeSeconds(view.created, zone)}</time>
          </dd>
          <dt className="text-text-muted">Valid until</dt>
          <dd className="mb-2 min-w-0 [overflow-wrap:anywhere] sm:mb-0">
            <time dateTime={view.expires}>{formatHubDateTimeSeconds(view.expires, zone)}</time>
            {rel && <span className="font-mono text-xs text-text-muted">{` ${rel}`}</span>}
          </dd>
          <dt className="text-text-muted">Resource</dt>
          <dd className="min-w-0 [overflow-wrap:anywhere]">
            <Mono>{view.resource}</Mono>
          </dd>
        </dl>
      </section>

      {view.consequences.length > 0 && (
        <section className={card} aria-labelledby="cf-cons-h">
          <h2 id="cf-cons-h" className="mb-2 text-sm font-semibold">
            What happens
          </h2>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {view.consequences.map((c, i) => (
              <li key={i} className="[overflow-wrap:anywhere]">
                {c}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className={card} aria-labelledby="cf-args-h">
        <h2 id="cf-args-h" className="mb-2 text-sm font-semibold">
          Arguments
        </h2>
        <pre
          id="cf-args"
          tabIndex={0}
          aria-labelledby="cf-args-h"
          className="m-0 max-h-96 overflow-auto whitespace-pre-wrap break-all rounded border border-border bg-bg px-3 py-2.5 font-mono text-xs leading-relaxed text-text md:text-[0.8rem]"
        >
          {args}
        </pre>
      </section>

      <div id="cf-decide" className={card}>
        {state === 'pending' ? (
          <DecideCard view={view} onDone={setState} onStatus={onStatus} />
        ) : (
          <FinalState view={view} state={state} zone={zone} />
        )}
        <div
          id="cf-status"
          role="status"
          data-tone={status.tone || undefined}
          className={cn(
            'mt-3 flex items-start gap-2 text-sm empty:mt-0',
            status.tone === 'warn' ? 'text-warn-text' : 'text-text-muted'
          )}
        >
          {status.text && status.tone === 'busy' && (
            <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden="true" />
          )}
          {status.text && status.tone === 'warn' && (
            <CircleX className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          {status.text && <span className="min-w-0 [overflow-wrap:anywhere]">{status.text}</span>}
        </div>
      </div>
    </div>
  );
}

function FinalState({ view, state, zone }: { view: ConfirmationView; state: string; zone: string }) {
  const words = finalWords(state, view, zone);
  const Icon =
    state === 'approved' || state === 'consumed'
      ? CircleCheck
      : state === 'declined'
        ? CircleX
        : state === 'expired'
          ? Clock
          : Info;
  return (
    <div className="flex items-start gap-3">
      <Icon
        className={cn('mt-0.5 h-5 w-5 shrink-0', state === 'approved' ? 'text-success-text' : 'text-text-muted')}
        aria-hidden="true"
      />
      <p id="cf-state-text" className="text-base">
        {words.main}
        {words.sub && <span className="mt-1 block text-sm text-text-muted">{words.sub}</span>}
      </p>
    </div>
  );
}
