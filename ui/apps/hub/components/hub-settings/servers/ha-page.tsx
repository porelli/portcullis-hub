'use client';

/**
 * <HAPage>: the High availability sub-tab's page (Kubernetes only; was
 * web/ha.js pageHtml / errorHtml; the mockup's ha_content), drawn inside
 * the section's <div id="ha-section"><div id="ha-root">. It reads
 * useHA(true): on open, after a maintenance change and on Try again.
 *
 * In the mockup's order:
 * - the experimental banner (data-ha-banner), whatever happens;
 * - data-ha-enabled: HA is on / HA is off, and the guarantee badge from
 *   guarantee_code (never its text);
 * - the Checklist card: one data-ha-item per item (data-ok, an icon, its
 *   label, ": <text>" when it isn't OK); while off, data-ha-command: the
 *   command in <Mono> with Copy and the old sentences;
 * - the warnings (data-ha-warnings), the Quorum card (data-ha-quorum),
 *   <HANodes>, <HASites> (desktop), <HAFrontdoor>, the Replicated volumes
 *   (data-ha-volumes, "since <short>") and Known gaps (data-ha-gaps).
 * - A failed read: only the banner, "The HA view couldn’t be read:
 *   <status> <message>." (data-ha-error) with Try again, and the
 *   `./portcullis ha enable` line.
 *
 * Read-only apart from Maintenance on / off (<HAMaintenance>): turning HA
 * on stays on the command line, and there is no button for it. Every
 * value from the Hub is a text node (Review Focus 3); anything outside a
 * list is never green (Review Focus 5).
 */
import * as React from 'react';
import { AlertTriangle, CheckCircle2, Copy, HardDrive, Info, XCircle } from 'lucide-react';
import { ApiError, type HAView } from '@portcullis/api';
import { Badge, Button, Mono, cn, toast } from '@portcullis/ui';
import { QUORUM, guaranteeBadge, itemLabel, quorumBadge, robustOf } from '../../../lib/hub-settings/servers/ha';
import { useHA } from '../../../lib/hub-settings/servers/queries';
import { useHubTime } from '../../../lib/time/hub-time';
import { SettingsCard } from '../settings-card';
import { COMMAND_COPIED, COMMAND_COPY_FAILED } from './join-code-dialog';
import { HAFrontdoor, WarnNote } from './ha-frontdoor';
import { shortOr } from './ha-maintenance';
import { HANodes, HASites } from './ha-nodes';

const WRAP = '[overflow-wrap:anywhere]';

export const HA_BANNER =
  'High availability is experimental. Try it on a test install first; leaving HA means a backup, a fresh init and a restore.';
export const HA_COMMAND = './portcullis ha enable';
export const CHECKLIST_SUB = 'What’s still missing for “zero loss on one failure”.';

function Banner() {
  return (
    <WarnNote data-ha-banner="">
      <strong>High availability is experimental.</strong> Try it on a test install first; leaving HA means a backup, a fresh{' '}
      <code>init</code> and a restore.
    </WarnNote>
  );
}

/** The failed read's sentence: "<status> <message>" without trailing dots. */
function errorWords(err: Error): string {
  const message = (err.message || 'failed').trim().replace(/\.+$/, '');
  const status = err instanceof ApiError && err.status ? err.status + ' ' : '';
  return status + message;
}

function Failed({ error, onRetry }: { error: Error; onRetry: () => void }) {
  return (
    <div className="space-y-3">
      <Banner />
      <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm">
        <span data-ha-error="" className={cn('min-w-0', WRAP)}>
          The HA view couldn’t be read: <Mono className={WRAP}>{errorWords(error)}</Mono>.
        </span>
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          Try again
        </Button>
      </div>
      <p className="text-sm text-text-muted">
        HA is turned on from the server’s command line: <Mono>{HA_COMMAND}</Mono>.
      </p>
    </div>
  );
}

/** writeText, then ok or failed; a failure's reason is never read. */
function writeClipboard(text: string, ok: () => void, failed: () => void) {
  try {
    const p = navigator.clipboard?.writeText(text);
    if (!p) failed();
    else p.then(ok, () => failed());
  } catch {
    failed();
  }
}

function Command({ v, allOK }: { v: HAView; allOK: boolean }) {
  const command = v.command || HA_COMMAND;
  const [note, setNote] = React.useState('');
  const copy = () =>
    writeClipboard(
      command,
      () => {
        setNote('');
        toast.success(COMMAND_COPIED);
      },
      () => setNote(COMMAND_COPY_FAILED)
    );
  return (
    <div data-ha-command="" className="mt-3 space-y-2 text-sm">
      <p>
        {(allOK ? 'Everything is ready. ' : 'Once every item is OK, ') +
          'turn HA on from the server’s command line (it can’t be done here):'}
      </p>
      <div className="flex min-w-0 items-center gap-2 rounded border border-border bg-surface-2 p-2">
        <Mono className="min-w-0 flex-1 break-all">{command}</Mono>
        <Button type="button" variant="ghost" size="sm" onClick={copy}>
          <Copy className="h-4 w-4" aria-hidden="true" />
          <span aria-hidden="true">Copy</span>
          <span className="sr-only">Copy the command</span>
        </Button>
      </div>
      {note ? (
        <p role="status" className="text-xs text-text-muted">
          {note}
        </p>
      ) : null}
      <p className="text-xs text-text-muted">
        It shows the same checklist and asks before it changes anything; sign-in is down for a few minutes during the switch.
      </p>
    </div>
  );
}

function Checklist({ v }: { v: HAView }) {
  const items = v.checklist || [];
  const allOK = items.length > 0 && items.every((it) => it.ok);
  return (
    <SettingsCard id="ha-checklist" title="Checklist" sub={CHECKLIST_SUB}>
      <ul data-ha-checklist="" className="space-y-1.5 text-sm">
        {items.map((it, i) => (
          <li key={i} data-ha-item={it.id} data-ok={it.ok ? 'true' : 'false'} className="flex items-start gap-2">
            {it.ok ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success-text" aria-hidden="true" />
            ) : (
              <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger-text" aria-hidden="true" />
            )}
            <span className={cn('min-w-0', WRAP)}>
              <span className="sr-only">{it.ok ? 'OK. ' : 'Not yet. '}</span>
              <b>{itemLabel(it.id)}</b>
              {it.ok ? '' : ': ' + it.text}
            </span>
          </li>
        ))}
      </ul>
      {v.enabled ? null : <Command v={v} allOK={allOK} />}
    </SettingsCard>
  );
}

function Notes({ list, icon, hook }: { list: string[]; icon: 'alert' | 'info'; hook: 'data-ha-warnings' | 'data-ha-gaps' }) {
  const Icon = icon === 'alert' ? AlertTriangle : Info;
  return (
    <ul {...{ [hook]: '' }} className="space-y-1.5 text-sm">
      {list.map((w, i) => (
        <li key={i} className="flex items-start gap-2">
          <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', icon === 'alert' ? 'text-warn-text' : 'text-text-muted')} aria-hidden="true" />
          <span className={cn('min-w-0', WRAP)}>{w}</span>
        </li>
      ))}
    </ul>
  );
}

function Volumes({ v }: { v: HAView }) {
  const { short } = useHubTime();
  return (
    <SettingsCard id="ha-volumes" title="Replicated volumes">
      <ul data-ha-volumes="" className="space-y-1.5 text-sm">
        {v.volumes.map((x, i) => {
          const r = robustOf(x.robustness);
          const since = shortOr(short, x.degraded_since);
          return (
            <li key={i} className="flex items-start gap-2">
              <HardDrive className="mt-0.5 h-4 w-4 shrink-0 text-text-muted" aria-hidden="true" />
              <span className={cn('inline-flex min-w-0 flex-wrap items-center gap-1', WRAP)}>
                <Mono className={WRAP}>{x.name}</Mono> <Badge variant={r.tone}>{r.word}</Badge>
                {since ? ' since ' + since : ''}
              </span>
            </li>
          );
        })}
      </ul>
    </SettingsCard>
  );
}

function Page({ v }: { v: HAView }) {
  const g = guaranteeBadge(v);
  const warnings = v.warnings || [];
  const gaps = v.known_gaps || [];
  return (
    <div className="min-w-0 space-y-3">
      <Banner />
      <div data-ha-enabled="" className="flex flex-wrap items-center gap-2">
        <Badge variant={v.enabled ? 'success' : 'info'}>{v.enabled ? 'HA is on' : 'HA is off'}</Badge>
        <Badge variant={g.tone} className={WRAP}>
          {g.word}
        </Badge>
      </div>
      <Checklist v={v} />
      {warnings.length ? <Notes list={warnings} icon="alert" hook="data-ha-warnings" /> : null}
      <SettingsCard id="ha-quorum" title="Quorum">
        <div data-ha-quorum="" className="flex flex-wrap gap-2">
          {QUORUM.map(([k, label]) => {
            const b = quorumBadge(label, v.quorum?.[k]);
            return (
              <Badge key={k} variant={b.tone}>
                {b.word}
              </Badge>
            );
          })}
        </div>
      </SettingsCard>
      <HANodes v={v} />
      <HASites sites={v.sites} />
      <HAFrontdoor v={v} />
      {(v.volumes || []).length ? <Volumes v={v} /> : null}
      {gaps.length ? (
        <SettingsCard id="ha-gaps" title="Known gaps">
          <Notes list={gaps} icon="info" hook="data-ha-gaps" />
        </SettingsCard>
      ) : null}
    </div>
  );
}

export function HAPage() {
  const ha = useHA(true);
  if (ha.isError) return <Failed error={ha.error} onRetry={() => void ha.refetch()} />;
  if (!ha.data) {
    return (
      <div className="space-y-3">
        <Banner />
        <p className="text-sm text-text-muted">Loading the HA view…</p>
      </div>
    );
  }
  return <Page v={ha.data} />;
}
