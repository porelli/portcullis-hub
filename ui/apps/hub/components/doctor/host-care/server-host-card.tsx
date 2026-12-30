'use client';

/**
 * <ServerHostCard id name>: one server's host care (contract §21.6,
 * §21.16), from useHostCare(id) (every 60 s), as toHostCareModel says it.
 *
 * - Nothing (no card) while the first read runs, and for a 404: a server
 *   the Hub has no host care for.
 * - Off: the one line "Host care is off on <name>. To turn it on, run
 *   ./portcullis host enable on that server.", nothing else (U2: the Hub
 *   never offers an "on"). A worker's line ends "On that server:
 *   ./portcullis host enable".
 * - Older agent (a worker): the name and the line that says to upgrade it,
 *   no writes (the Hub sends it nothing).
 * - An offline worker (the server list's state): what was last read stays
 *   under an Offline badge and "<name> is offline: its status was last
 *   read <ago>, at <time>" (never "stale"), the three writes are disabled
 *   and one line says why (the Hub refuses them: nothing is kept for later).
 * - Unreadable: the name and "Can't read host care's status." (no class:
 *   the API carries none), the Hub's own pending settings and request
 *   (known whatever the host's status), and the writes (the dialog warns).
 * - On or stale: the name and its badge; the stale age; the settings in
 *   effect ("In effect: …" while the Hub's newer ones wait, and a refusal
 *   of the host's), the Hub's settings the host hasn't applied yet
 *   ("Waiting for the host to apply (seq n)"); the zone;
 *   the updates line; the reboot lines; the checks that aren't ok; the
 *   kernel groups; Change settings, Reboot now and Reboot in the next
 *   window (writes: off while impersonating; only off has none).
 * - A failed read (not a 404) says so in its own line; the last answer
 *   stays under it, marked as the one read at <time>, never as current
 *   (the dialog then warns as for an unreadable status, without the old
 *   window or earliest-run times).
 *
 * Text in `backticks` (commands) shows as code. Every host value is a text
 * node.
 */
import * as React from 'react';
import { ApiError } from '@portcullis/api';
import { Badge, Button, cn } from '@portcullis/ui';
import { toHostCareModel, zonedTime, type HostCareModel, type HostCareView, type HostCareWhen } from '../../../lib/host-care/model';
import { useHostCare } from '../../../lib/host-care/queries';
import { settingsWords } from '../../../lib/host-care/settings-form';
import { useHubTime } from '../../../lib/time/hub-time';
import { CodeText } from './code-text';
import { HostSettingsSheet } from './host-settings-sheet';
import { KernelGroups } from './kernel-groups';
import { RebootDialog } from './reboot-dialog';

export const OFFLINE_TEXT = "This server is offline: settings and reboot requests can't reach it until it's back.";

const CARD = 'min-w-0 space-y-3 rounded-lg border border-border bg-surface p-4';
const WARN = 'rounded border border-warn/40 bg-warn/10 px-3 py-2 text-sm [overflow-wrap:anywhere]';

const REFUSED: Record<NonNullable<HostCareModel['settingsRefused']>['why'], string> = {
  invalid: 'they are not valid',
  seq_not_newer: 'their number is not newer than the ones it runs',
  unreadable: "it can't read the settings file",
  owner: 'the settings file has the wrong owner or permissions',
  too_large: 'the settings file is too large',
};

const isNotFound = (err: unknown) => err instanceof ApiError && err.status === 404;

export function ServerHostCard({ id, name, offline = false }: { id: string; name: string; offline?: boolean }) {
  const q = useHostCare(id);
  if (isNotFound(q.error)) return null;
  if (!q.data) {
    if (!q.isError) return null;
    return (
      <div data-hc-card={id} className={CARD}>
        <h3 className="text-base font-semibold [overflow-wrap:anywhere]">{name}</h3>
        <ReadFailed message={q.error.message} />
      </div>
    );
  }
  return (
    <Body
      id={id}
      name={name}
      offline={offline}
      view={q.data}
      failed={q.isError ? q.error.message : null}
      readAt={q.dataUpdatedAt}
    />
  );
}

function ReadFailed({ message, readAt }: { message: string; readAt?: string }) {
  return (
    <p role="alert" data-hc-read-failed="" className="text-sm text-danger-text [overflow-wrap:anywhere]">
      Host care&apos;s status can&apos;t be read right now: {(message || 'Failed').replace(/\.+$/, '')}.
      {readAt ? ` What follows was read at ${readAt} and may be out of date.` : ''}
    </p>
  );
}

function Body({
  id,
  name,
  offline,
  view,
  failed,
  readAt,
}: {
  id: string;
  name: string;
  offline: boolean;
  view: HostCareView;
  failed: string | null;
  readAt: number;
}) {
  const time = useHubTime();
  const offlineId = React.useId();
  const [sheet, setSheet] = React.useState(false);
  const [reboot, setReboot] = React.useState<HostCareWhen | null>(null);
  const m = toHostCareModel(view, new Date(), name, offline);
  const failedLine = failed !== null ? <ReadFailed message={failed} readAt={time.dateTime(new Date(readAt).toISOString())} /> : null;

  if (m.state === 'off') {
    return (
      <div data-hc-card={id} data-hc-off="" className={CARD}>
        {failedLine}
        <p data-hc-state="off" className={cn('text-sm [overflow-wrap:anywhere]', failed !== null && 'opacity-70')}>
          <CodeText text={m.stateLine} />
        </p>
      </div>
    );
  }
  const status = view.status;
  const windowStart = status?.reboot.window_next ? zonedTime(status.tz, status.reboot.window_next.start) : null;
  // Every state but off keeps the writes (Review Focus: a stale or unreadable status warns in the dialog),
  // disabled while the worker is offline.
  const off = { disabled: offline, 'aria-describedby': offline ? offlineId : undefined };
  const actions = (
    <>
      {offline ? (
        <p id={offlineId} data-hc-offline="" className={WARN}>
          {OFFLINE_TEXT}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="button" write variant="outline" size="sm" {...off} onClick={() => setSheet(true)}>
          Change settings
        </Button>
        <Button type="button" write variant="outline" size="sm" {...off} onClick={() => setReboot('now')}>
          Reboot now
        </Button>
        <Button type="button" write variant="outline" size="sm" {...off} onClick={() => setReboot('window')}>
          Reboot in the next window
        </Button>
      </div>
      {sheet ? (
        <HostSettingsSheet
          server={id}
          name={name}
          view={view}
          model={m}
          failed={failed !== null}
          onClose={() => setSheet(false)}
        />
      ) : null}
      {reboot ? (
        <RebootDialog
          server={id}
          name={name}
          when={reboot}
          model={m}
          status={m.state === 'unreadable' ? null : status}
          windowStart={m.state === 'unreadable' || failed !== null ? null : windowStart}
          failed={failed !== null}
          onClose={() => setReboot(null)}
        />
      ) : null}
    </>
  );

  const pend = m.pendingSettings;
  const pendingSettingsLine = pend ? (
    <p data-hc-pending-settings="" className="text-sm text-text-muted [overflow-wrap:anywhere]">
      Waiting for the host to apply (seq {pend.seq}): {settingsWords(pend)}
    </p>
  ) : null;
  const pendingRequestLine = m.pendingRequest ? (
    <p data-hc-pending-request="" className="text-sm [overflow-wrap:anywhere]">
      Reboot request sent ({m.pendingRequest.kind === 'reboot_now' ? 'now' : 'in the next window'}): waiting for the
      host to take it.
    </p>
  ) : null;

  if (m.state === 'older_agent') {
    return (
      <div data-hc-card={id} className={CARD}>
        <h3 className="text-base font-semibold [overflow-wrap:anywhere]">{name}</h3>
        {failedLine}
        <p data-hc-state="older_agent" className={cn('text-sm [overflow-wrap:anywhere]', failed !== null && 'opacity-70')}>
          <CodeText text={m.stateLine} />
        </p>
      </div>
    );
  }

  if (m.state === 'unreadable') {
    return (
      <div data-hc-card={id} className={CARD}>
        <h3 className="text-base font-semibold [overflow-wrap:anywhere]">{name}</h3>
        {failedLine}
        <p data-hc-state="unreadable" className="text-sm">
          Can&apos;t read host care&apos;s status.
        </p>
        {pendingSettingsLine}
        {pendingRequestLine}
        {actions}
      </div>
    );
  }

  return (
    <div data-hc-card={id} className={CARD}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <h3 className="min-w-0 text-base font-semibold [overflow-wrap:anywhere]">{name}</h3>
        <Badge variant={m.state === 'stale' ? 'warn' : 'success'} data-hc-badge="">
          {m.offline ? 'Offline' : m.state === 'stale' ? 'Stale' : 'On'}
        </Badge>
      </div>
      {failedLine}
      <div className={cn('min-w-0 space-y-3', failed !== null && 'opacity-70')} data-hc-old={failed !== null ? '' : undefined}>
        {m.staleText ? (
          <p data-hc-stale="" className={WARN}>
            {m.staleText}
          </p>
        ) : null}
        <div className="space-y-1 text-sm">
          <p data-hc-settings="" className="[overflow-wrap:anywhere]">
            {m.settings
              ? `${pend ? 'In effect: ' : ''}${settingsWords(m.settings)}`
              : pend
                ? 'In effect: none yet (report only)'
                : 'No settings yet (report only)'}
          </p>
          {m.settingsRefused ? (
            <p data-hc-refused="" className="text-warn-text [overflow-wrap:anywhere]">
              The host refused the settings{m.settingsRefused.seq !== null ? ` (seq ${m.settingsRefused.seq})` : ''}:{' '}
              {REFUSED[m.settingsRefused.why]}.
            </p>
          ) : null}
          {pendingSettingsLine}
          {status ? (
            <p data-hc-zone="" className="text-xs text-text-muted [overflow-wrap:anywhere]">
              Times in {status.tz} (the server’s zone).
            </p>
          ) : null}
        </div>
        <ul className="space-y-1 text-sm [overflow-wrap:anywhere]">
          {m.updatesLine ? <li data-hc-updates="">Updates: {m.updatesLine}</li> : null}
          {m.rebootLine ? (
            <li data-hc-reboot="">
              <CodeText text={m.rebootLine} />
            </li>
          ) : null}
          {m.pendingLine ? <li data-hc-pending="">{m.pendingLine}</li> : null}
          {m.requestLine ? <li data-hc-request="">{m.requestLine}</li> : null}
        </ul>
        {pendingRequestLine}
        {m.checks.length ? (
          <ul data-hc-checks="" aria-label={`Checks that need attention on ${name}`} className="space-y-1 text-sm">
            {m.checks.map((c) => (
              <li key={c.id} className="flex min-w-0 flex-wrap items-center gap-2">
                <Badge variant={c.tone} data-hc-badge="">
                  {c.severity}
                </Badge>
                <span className="min-w-0 [overflow-wrap:anywhere]">{c.text}</span>
              </li>
            ))}
          </ul>
        ) : null}
        <KernelGroups groups={m.kernelGroups} dropped={m.kernelDropped} />
      </div>
      {actions}
    </div>
  );
}
