'use client';

/**
 * <RevokeWatch id name listed> (Review Focus 2; was web/servers.js
 * runListAction's lost-answer toast and revokeOutcome; the mockup's
 * "a revoke whose answer was lost: polled, in place"): a warn note above
 * the servers card, "The answer to the revoke of <name> was lost (the Hub
 * restarted?): checking its outcome every 3 s… up to 30 min", while
 * revokeOutcome() asks GET /api/servers every 3 s for at most 30 min.
 * Then the note says the outcome's text in its tone (success, warning,
 * error: OUTCOME_TONE). When the client refuses another reload
 * (ReloadRefusedError) the note says so instead, in the error tone. The note
 * is role="status" throughout.
 *
 * It only GETs: the revoke is never sent again (a repeated revoke needs a
 * new fresh sign-in, from a click). Unmounted, it stops: no read after.
 * Server text (the parked line) is a text node. onEnd gets the outcome
 * (the section reads the list again).
 *
 * sleep and now are revokeOutcome's (tests pass their own clock).
 */
import * as React from 'react';
import { AlertTriangle, CheckCircle2, XCircle } from 'lucide-react';
import { ReloadRefusedError } from '@portcullis/api';
import { cn } from '@portcullis/ui';
import { revokeOutcome, type RevokeDeps, type RevokeOutcome } from '../../../lib/hub-settings/servers/revoke-outcome';
import { readServers } from '../../../lib/hub-settings/servers/queries';

export interface RevokeWatchProps {
  id: string;
  /** The server's real name ("the primary" for the primary). */
  name: string;
  /** It was in the list before the revoke. */
  listed: boolean;
  onEnd?: (o: RevokeOutcome) => void;
  sleep?: RevokeDeps['sleep'];
  now?: RevokeDeps['now'];
}

/** The drawn note while the outcome is asked for. */
export const lostText = (name: string) =>
  `The answer to the revoke of ${name} was lost (the Hub restarted?): checking its outcome every 3 s… up to 30 min`;

/** revokeOutcome's tones as the note's (success / warning / error), explicitly. */
export const OUTCOME_TONE: Readonly<Record<RevokeOutcome['tone'], { cls: string; Icon: typeof AlertTriangle }>> = {
  success: { cls: 'border-success/40 bg-success/10 text-success-text', Icon: CheckCircle2 },
  warn: { cls: 'border-warn/40 bg-warn/10 text-warn-text', Icon: AlertTriangle },
  danger: { cls: 'border-danger/40 bg-danger/10 text-danger-text', Icon: XCircle },
};

/** Ends the watch: thrown into revokeOutcome by its reads and waits once unmounted. */
class Stopped extends Error {}

export function RevokeWatch({ id, name, listed, onEnd, sleep, now }: RevokeWatchProps) {
  const [outcome, setOutcome] = React.useState<RevokeOutcome | null>(null);
  // The client refused to reload again: no read can answer, so say why.
  const [refused, setRefused] = React.useState('');
  const onEndRef = React.useRef(onEnd);
  React.useEffect(() => {
    onEndRef.current = onEnd;
  }, [onEnd]);

  React.useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let wake: (() => void) | undefined;
    const check = () => {
      if (stopped) throw new Stopped();
    };
    const wait = (ms: number) =>
      new Promise<void>((resolve) => {
        wake = resolve;
        timer = setTimeout(resolve, ms);
      });
    void revokeOutcome(id, listed, {
      get: async () => {
        check();
        const p = await readServers();
        check();
        return p;
      },
      // A wait that throws once unmounted (revokeOutcome doesn't catch its sleep).
      sleep: async (ms) => {
        check();
        await (sleep ? sleep(ms) : wait(ms));
        check();
      },
      now,
      name: () => name,
    }).then(
      (o) => {
        if (stopped) return;
        setOutcome(o);
        onEndRef.current?.(o);
      },
      // Stopped (unmounted), or the refused reload.
      (e: unknown) => {
        if (!stopped && e instanceof ReloadRefusedError) setRefused(e.message);
      }
    );
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      wake?.();
    };
    // One watch per mount: the section keys it by revoke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const tone = OUTCOME_TONE[outcome ? outcome.tone : refused ? 'danger' : 'warn'];
  const Icon = tone.Icon;
  return (
    <div role="status" data-srv-lost={id} className={cn('flex items-start gap-2 rounded-md border px-3 py-2 text-sm', tone.cls)}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      {outcome || refused ? (
        <p className="min-w-0 [overflow-wrap:anywhere]">{outcome ? outcome.text : refused}</p>
      ) : (
        <p className="min-w-0 [overflow-wrap:anywhere]">
          <b>The answer to the revoke of {name} was lost</b> (the Hub restarted?): checking its outcome every 3 s…{' '}
          <span className="text-xs text-text-muted">up to 30 min</span>
        </p>
      )}
    </div>
  );
}
