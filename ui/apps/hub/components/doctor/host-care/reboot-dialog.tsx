'use client';

/**
 * <RebootDialog server name when model onClose>: what a requested reboot
 * does (contract §21.4, §21.16; user rulings U1 and U4), then the fresh
 * sign-in.
 *
 * - "now": the server reboots now if no Portcullis operation runs; the
 *   primary after a core backup, with sign-in down until it is back; a
 *   Docker or Podman worker with its apps down and no core backup needed; a
 *   Kubernetes node after a core backup, with its apps down (rebootHost,
 *   from the model's kube). A reboot now never says it waits for the window.
 * - "window": the same, in the next maintenance window (its start when the
 *   host reported it); inside a window, in the one after the current one
 *   (no time: the status gives only the current window).
 * - The 24 h limit (U1), always (data-hc-limit), and when host care's own
 *   last reboot is less than 24 h old, the time the request can run
 *   (data-hc-earliest).
 * - A stale status: "host care hasn't reported for <age>; the request runs
 *   when it next does"; an unreadable one: "host care's status can't be
 *   read; the request runs when host care next reads it"
 *   (data-hc-dialog-stale); a failed last read warns as unreadable, and
 *   the old answer's earliest run is not shown.
 * - rebootNotes: the request expires before the 24 h limit lets it run
 *   (data-hc-expires), a boot-loop hold (data-hc-hold), no settings yet
 *   (data-hc-report-only), a waiting request it replaces
 *   (data-hc-replaces).
 * - "Sign in and reboot" starts the fresh sign-in inside the click
 *   (useRequestReboot), then one POST with the proof. Accepted: the toast
 *   "Reboot requested.", the dialog closes. Cancel while the sign-in window
 *   is open cancels it (cancelFreshAuth): nothing is sent and nothing
 *   shows (shownRefusal). Any other failure stays in the dialog.
 */
import * as React from 'react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  agoWords,
  cancelFreshAuth,
  toast,
} from '@portcullis/ui';
import { isWorker, rebootEarliestRun, type HostCareModel, type HostCareStatus, type HostCareWhen } from '../../../lib/host-care/model';
import { useRequestReboot } from '../../../lib/host-care/queries';
import { shownRefusal } from '../../../lib/hub-settings/refusal';
import { CodeText } from './code-text';

export const LIMIT_TEXT =
  'Host care reboots a server at most once in 24 hours. If it rebooted in the last 24 hours, this request waits until then (a reboot now stays valid for 6 hours, one for the window until that window ends).';
export const REQUESTED = 'Reboot requested.';

/** Which host a reboot is for: the Docker or Podman primary, one of its workers, or a Kubernetes node. */
export type RebootHost = 'primary' | 'worker' | 'node';

/** The host a card's server is: on Kubernetes always a node, else the primary or a worker. */
export function rebootHost(server: string, kube: boolean): RebootHost {
  if (kube) return 'node';
  return isWorker(server) ? 'worker' : 'primary';
}

const DOWN: Record<RebootHost, string> = {
  primary: 'Sign-in is down until it is back.',
  worker: 'Its apps are down until it is back; no core backup is needed.',
  node: 'Its apps are down until it is back.',
};

/**
 * inWindow: the host's window_next has started (§21.11: it is the current
 * window), and a window request runs in the first window that starts after
 * it (§21.4): the one after this, whose start the status doesn't give.
 * Only a worker's reboot takes no core backup.
 */
export function whatHappens(when: HostCareWhen, host: RebootHost, windowStart: string | null, inWindow = false): string {
  const backup = host === 'worker' ? ',' : ', after a core backup,';
  const down = DOWN[host];
  if (when === 'now') return `The server reboots now${backup} if no Portcullis operation is running. ${down}`;
  const which = inWindow ? 'the maintenance window after the current one' : `its next maintenance window${windowStart ? ` (${windowStart})` : ''}`;
  return `The server reboots in ${which}${backup} if no Portcullis operation is running then. ${down}`;
}

/** window_next has started by the Hub's clock: it is the current window (§21.11). */
export function inCurrentWindow(status: HostCareStatus | null, readAt: string): boolean {
  const w = status?.reboot.window_next;
  return !!w && Date.parse(w.start) <= Date.parse(readAt);
}

/**
 * The warning for a status that is stale (its age by the Hub's clock) or
 * can't be read; null otherwise. what: the request (the dialog) or the
 * settings (the settings sheet).
 */
export function staleWarning(
  model: HostCareModel,
  status: HostCareStatus | null,
  failed = false,
  what: 'request' | 'settings' = 'request'
): string | null {
  const runs = what === 'request' ? 'the request runs' : 'the settings apply';
  if (model.state === 'unreadable' || failed) return `Host care's status can't be read; ${runs} when host care next reads it.`;
  if (model.state !== 'stale' || !status) return null;
  const age = agoWords(status.written_at, Date.parse(model.readAt)).replace(/ ago$/, '');
  return `Host care hasn't reported for ${age}; ${runs} when it next does.`;
}

/** How long a reboot now request stays valid (§21.4). */
const NOW_VALID_MS = 6 * 3_600_000;

export const EXPIRES_NOW =
  'This request expires before then and will not run. Ask for the next window instead, or run `./portcullis host reboot` on the server.';
export const EXPIRES_WINDOW =
  'The next window ends before then: this request expires before then and will not run. Ask again after that, or run `./portcullis host reboot` on the server.';
export const REPLACES = 'This replaces the request that is still waiting.';
export const REPORT_ONLY = "Host care has no settings yet (report only): this request won't run until host care applies settings.";
export const holdText = (name: string) =>
  `A boot-loop hold is set: this request won't run until you clear it with \`sudo ./portcullis host clear-hold\` on ${name}.`;

export interface RebootNote {
  id: 'expires' | 'hold' | 'report-only' | 'replaces';
  text: string;
}

/**
 * What would keep this request from running, or what it replaces (§21.4,
 * §21.3, §21.12): it expires before the 24 h limit lets it run (not shown
 * when the last read failed: the times are old), a hold, no settings yet
 * (report only), a request still waiting.
 */
export function rebootNotes(
  when: HostCareWhen,
  model: HostCareModel,
  status: HostCareStatus | null,
  name: string,
  failed = false
): RebootNote[] {
  const notes: RebootNote[] = [];
  const readAt = Date.parse(model.readAt);
  const earliest = !failed && status ? rebootEarliestRun(status, new Date(readAt)) : null;
  if (earliest) {
    // Inside the current window the request waits for the one after, whose end the status doesn't give.
    const w = status?.reboot.window_next;
    const end = w && !inCurrentWindow(status, model.readAt) ? Date.parse(w.end) : null;
    if (when === 'now' && earliest.getTime() > readAt + NOW_VALID_MS) notes.push({ id: 'expires', text: EXPIRES_NOW });
    if (when === 'window' && end !== null && end < earliest.getTime()) notes.push({ id: 'expires', text: EXPIRES_WINDOW });
  }
  if (status?.reboot.hold) notes.push({ id: 'hold', text: holdText(name) });
  if (status?.settings.source === 'none') notes.push({ id: 'report-only', text: REPORT_ONLY });
  if (model.pendingRequest || status?.reboot.request?.state === 'accepted') notes.push({ id: 'replaces', text: REPLACES });
  return notes;
}

export interface RebootDialogProps {
  server: string;
  name: string;
  when: HostCareWhen;
  model: HostCareModel;
  status: HostCareStatus | null;
  /** The next window's start in the server's zone, when known. */
  windowStart: string | null;
  /** The last read failed: what the card shows is old. */
  failed?: boolean;
  onClose: () => void;
}

export function RebootDialog({ server, name, when, model, status, windowStart, failed = false, onClose }: RebootDialogProps) {
  const request = useRequestReboot(server);
  const [busy, setBusy] = React.useState(false);
  const [waiting, setWaiting] = React.useState('');
  const [error, setError] = React.useState('');
  const live = React.useRef(true);
  React.useEffect(
    () => () => {
      live.current = false;
    },
    []
  );

  const cancel = () => {
    if (busy) cancelFreshAuth();
    onClose();
  };

  // No await before request(): the sign-in window opens inside the click.
  const approve = () => {
    if (busy) return;
    setBusy(true);
    setError('');
    request(when, { onStatus: (t) => live.current && setWaiting(t) }).then(
      () => {
        toast.success(REQUESTED);
        if (live.current) onClose();
      },
      (err: unknown) => {
        if (!live.current) return;
        setBusy(false);
        setWaiting('');
        const r = shownRefusal(err);
        if (r) setError(r.text);
      }
    );
  };

  const last = status?.reboot.last;
  const warning = staleWarning(model, status, failed);
  const notes = rebootNotes(when, model, status, name, failed);
  // With an old or unreadable answer windowStart is null and no window is named.
  const inWindow = windowStart !== null && inCurrentWindow(status, model.readAt);
  const title = when === 'now' ? `Reboot ${name} now?` : `Reboot ${name} in the next window?`;
  return (
    <Dialog open onOpenChange={(o) => !o && cancel()}>
      <DialogContent data-hc-reboot-dialog={when} className="max-h-dvh overflow-y-auto">
        <DialogHeader className="pr-10 text-left">
          <DialogTitle className="[overflow-wrap:anywhere]">{title}</DialogTitle>
          <DialogDescription>{whatHappens(when, rebootHost(server, model.kube), windowStart, inWindow)}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <p data-hc-limit="">{LIMIT_TEXT}</p>
          {model.earliestRun && last && !failed ? (
            <p data-hc-earliest="" className="font-medium">
              Host care rebooted this server {agoWords(last.at, Date.parse(model.readAt))}: this request can run from{' '}
              {model.earliestRun}.
            </p>
          ) : null}
          {notes.map((n) => (
            <p
              key={n.id}
              {...{ [`data-hc-${n.id}`]: '' }}
              className="rounded border border-warn/40 bg-warn/10 px-3 py-2 [overflow-wrap:anywhere]"
            >
              <CodeText text={n.text} />
            </p>
          ))}
          {warning ? (
            <p data-hc-dialog-stale="" className="rounded border border-warn/40 bg-warn/10 px-3 py-2">
              {warning}
            </p>
          ) : null}
          <p>A fresh sign-in follows.</p>
          {waiting ? (
            <p role="status" className="text-text-muted">
              {waiting}
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="text-danger-text [overflow-wrap:anywhere]">
              {error}
            </p>
          ) : null}
        </div>
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" onClick={cancel}>
            Cancel
          </Button>
          <Button type="button" write variant="danger" aria-disabled={busy || undefined} onClick={approve}>
            Sign in and reboot
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
