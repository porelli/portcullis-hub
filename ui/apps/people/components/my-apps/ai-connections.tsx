'use client';

/**
 * The person's own AI connections and recent AI activity (web/myai.js
 * mineHtml, loadMine and disconnect; GET /api/me/ai, ['me-ai']):
 *
 *   - one row per connection with its words (connWords) and Disconnect…,
 *     which keeps its in-place confirm (notes choice 10): the question,
 *     the red Disconnect and Cancel (focused). Go DELETEs
 *     /api/me/ai/connections/{client} ("Disconnecting…"), then reads
 *     ['me-ai'] again; a refusal is the Hub's text in the row (role="alert").
 *   - Recent AI activity: the first RECENT lines, then "All (n)" with the
 *     rest; each line's name in Mono, its decision in words with an icon
 *     (never colour alone), a visible time in Hub time, and "Review on the
 *     confirm page ↗" only for a confirm line with a valid id.
 *   - A read failure is one warn line; the rest of the card stays.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, ExternalLink, Pause, Unplug, X } from 'lucide-react';
import { api, unwrap, type AccessLine, type MyAIConnection } from '@portcullis/api';
import { Button, Mono, shortHubDateTime, useSession } from '@portcullis/ui';
import { RECENT, decisionOf, lineName, type DecisionKind } from '../../lib/my-apps/ai';
import { ME_AI_KEY, refusalText, useMyAI } from '../../lib/my-apps/queries';
import { connWords, useWhen } from '../../lib/my-apps/when';
import { FieldError, Tag, type Tone } from './parts';

const TOUCH = { minHeight: 'var(--pc-touch)' } as const;

export const DISCONNECT_NOTE =
  'Disconnect ends all your Claude connectors at once. It stops new sign-ins and token refreshes for that client at once; requests already signed in can keep working for up to 5 minutes.';

function ConnRow({ c }: { c: MyAIConnection }) {
  const qc = useQueryClient();
  const { day, hub } = useWhen();
  const label = c.label || c.client;
  const [asking, setAsking] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const cancelRef = React.useRef<HTMLButtonElement>(null);
  const askRef = React.useRef<HTMLButtonElement>(null);

  React.useEffect(() => {
    if (asking) cancelRef.current?.focus();
  }, [asking]);

  const cancel = () => {
    setAsking(false);
    // Back to Disconnect… once it is drawn again.
    requestAnimationFrame(() => askRef.current?.focus());
  };

  const go = async () => {
    setAsking(false);
    setBusy(true);
    setError('');
    try {
      await unwrap<void>(
        await api.DELETE('/api/me/ai/connections/{client}', { params: { path: { client: c.client } } })
      );
      await qc.refetchQueries({ queryKey: ME_AI_KEY });
    } catch (err) {
      setError(refusalText(err) || 'The connection could not be ended');
    } finally {
      setBusy(false);
    }
  };

  return (
    <li
      className="flex flex-wrap items-center gap-2 py-2"
      data-mai-conn=""
      data-mai-client={c.client}
      data-mai-label={label}
    >
      <span className="min-w-0 flex-1 break-words">
        <b>{label}</b> <span className="text-sm text-text-muted">{connWords(c, day, hub)}</span>
      </span>
      {asking ? null : (
        <Button
          ref={askRef}
          type="button"
          size="sm"
          variant="outline"
          write
          data-mai-act="disconnect"
          disabled={busy}
          onClick={() => {
            setError('');
            setAsking(true);
          }}
          className="border-danger/60 text-danger-text"
          style={TOUCH}
        >
          <Unplug className="h-4 w-4" aria-hidden="true" />
          Disconnect…
        </Button>
      )}
      <div data-mai-conn-panel="" className="basis-full">
        {asking ? (
          <div className="ma-confirm rounded border border-warn/60 p-3">
            <p className="text-sm">
              Disconnect {label}? It must ask for your passkey and your consent again to reconnect.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="danger"
                write
                data-mai-act="disconnect-go"
                onClick={() => void go()}
                style={TOUCH}
              >
                Disconnect
              </Button>
              <Button
                ref={cancelRef}
                type="button"
                size="sm"
                variant="outline"
                data-mai-act="cancel"
                onClick={cancel}
                style={TOUCH}
              >
                Cancel
              </Button>
            </div>
          </div>
        ) : null}
      </div>
      <div className="basis-full text-sm text-text-muted" data-mai-conn-status="" role="status">
        {busy ? 'Disconnecting…' : ''}
      </div>
      {error ? (
        <div className="basis-full">
          <FieldError>{error}</FieldError>
        </div>
      ) : null}
    </li>
  );
}

const MARKS: Record<DecisionKind, { tone: Tone; icon?: React.ComponentType<{ className?: string }> }> = {
  allow: { tone: 'ok', icon: Check },
  confirm: { tone: 'warn', icon: Pause },
  deny: { tone: 'bad', icon: X },
  rate_limited: { tone: 'bad', icon: X },
  other: { tone: 'off' },
  cut_off: { tone: 'warn' },
};

function Line({ l, at }: { l: AccessLine; at: (iso: string) => string }) {
  const d = decisionOf(l);
  const m = MARKS[d.kind];
  const when = at(String(l.time || ''));
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-2 py-1">
      <Mono className="min-w-0 break-all">{lineName(l)}</Mono>
      {d.words ? (
        <Tag tone={m.tone} icon={m.icon}>
          {d.words}
        </Tag>
      ) : null}
      {d.confirmation ? (
        <a
          className="inline-flex items-center gap-1 text-sm underline"
          href={'/confirm/?id=' + encodeURIComponent(d.confirmation)}
          style={TOUCH}
        >
          Review on the confirm page
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
        </a>
      ) : null}
      <time className="text-xs text-text-muted" dateTime={String(l.time || '')}>
        {when}
      </time>
    </li>
  );
}

export function AIConnections() {
  const mine = useMyAI();
  const zone = useSession().time_zone || 'UTC';
  // "22 Dec, 10:40" in the Hub's zone (the year when it isn't this one).
  const at = React.useCallback((iso: string) => shortHubDateTime(iso, zone, Date.now()), [zone]);

  if (mine.isPending) {
    return (
      <div data-mai-mine="">
        <p className="text-sm text-text-muted">Loading…</p>
      </div>
    );
  }
  if (mine.isError || !mine.data) {
    return (
      <div data-mai-mine="">
        <p className="text-sm text-warn-text">Your AI connections can’t be read right now. Try again later.</p>
      </div>
    );
  }
  const v = mine.data;
  const conns = v.connections || [];
  const act = v.activity || [];
  return (
    <div data-mai-mine="">
      {conns.length ? (
        <ul className="divide-y divide-border">
          {conns.map((c) => (
            <ConnRow key={c.client} c={c} />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-text-muted">No AI connections yet.</p>
      )}
      <p className="mt-2 text-sm text-text-muted">{DISCONNECT_NOTE}</p>
      <h3 className="mt-4 text-sm font-semibold">
        Recent AI activity
        {v.activity_older_not_loaded ? (
          <span className="font-normal text-text-muted" data-mai-older="">
            {' '}
            · older activity isn’t loaded
          </span>
        ) : null}
        {v.activity_incomplete ? (
          <span className="font-normal text-text-muted" data-mai-incomplete="">
            {' '}
            (some may be missing right now)
          </span>
        ) : null}
      </h3>
      {act.length === 0 ? (
        <p className="text-sm text-text-muted">none yet</p>
      ) : (
        <>
          <ul className="mai-lines">
            {act.slice(0, RECENT).map((l, i) => (
              <Line key={i} l={l} at={at} />
            ))}
          </ul>
          {act.length > RECENT ? (
            <details className="mai-all">
              <summary className="inline-flex cursor-pointer items-center text-sm underline" style={TOUCH}>
                All ({act.length})
              </summary>
              <ul className="mai-lines">
                {act.slice(RECENT).map((l, i) => (
                  <Line key={i} l={l} at={at} />
                ))}
              </ul>
            </details>
          ) : null}
        </>
      )}
    </div>
  );
}
