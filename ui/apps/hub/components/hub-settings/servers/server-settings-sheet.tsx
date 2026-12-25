'use client';

/**
 * <ServerSettingsSheet id onClose> (was web/servers.js detailHtml /
 * readDetail / save; the Servers mockup's detail_frames): one server's
 * Settings in a sheet (full screen below md), mounted while open. It reads
 * GET /api/servers/{id} (useServer).
 *
 * - data-srv-settings="<id>" on the form; a cluster node's also carries
 *   data-srv-cluster. The title is the name; the sub "<id> · worker ·
 *   settings", "primary · scheduled backups" or "<id> · cluster node ·
 *   settings".
 * - A worker: Name (data-srv-name, 64), Local networks ("Use the default
 *   list", data-srv-nets-default; the box data-srv-nets, one CIDR per
 *   line, off while the default is ticked), the folder roots as reported
 *   (<Mono>, or "not reported yet"), then <ScheduleField>.
 * - The primary: <ScheduleField> only. A cluster node: Name only and the
 *   line "<role> · <class> · site <site>[ · mesh <ip>]" (old detailHtml).
 * - "Instances: <ids>" when it has any (not on a cluster node, as before).
 * - The footer: <CardFooter> over useCardDraft ("No changes" / "N
 *   changes"), Cancel and Save (data-srv-act="save"). Save PUTs
 *   readSettings() to /api/servers/<id>/settings (no fresh sign-in):
 *   done → the toast "Saved.", the sheet closes, invalidateServers. A
 *   refusal stays in the sheet: next to its field when `field` names one
 *   shown here (name, local_networks, backup_schedule…), else under the
 *   footer; the Settings counts are read again either way.
 * - Save is off while the schedule can't be sent (an hour outside 0–23, a
 *   weekly schedule without a weekday: Review Focus 4).
 * - Impersonating (R6, Review Focus 6): the values show read only, Save
 *   and Cancel are the disabled writes with one READ_ONLY_REASON, and
 *   nothing is sent. The sheet still opens.
 * - Closing with changes (Cancel, ×, Esc, a click outside) asks the leave
 *   guard first (useLeaveAsk: "Leave <name>’s settings?"); while a save is
 *   in flight it doesn't close.
 *
 * Every server value (names, bind roots, instance ids, role, site) is a
 * text node.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, unwrap, type ServerDetail, type ServerSettingsBody } from '@portcullis/api';
import {
  Input,
  Mono,
  READ_ONLY_REASON,
  ReadOnlyReasonScope,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  cn,
  toast,
  useCanWrite,
  useMediaQuery,
} from '@portcullis/ui';
import { CardFooter } from '../card-footer';
import { useLeaveAsk } from '../../instance/leave-guard';
import { useCardDraft } from '../../../lib/hub-settings/draft';
import { invalidateSettingsCounts } from '../../../lib/hub-settings/attention';
import { shownRefusal, type Refusal } from '../../../lib/hub-settings/refusal';
import { isClusterNode, isPrimary, readSettings, type SettingsDraft } from '../../../lib/hub-settings/servers/model';
import { invalidateServers, useServer } from '../../../lib/hub-settings/servers/queries';
import { ScheduleField, scheduleProblem } from './schedule-field';

export const SAVED = 'Saved.';
export const NETS_HINT = 'One CIDR per line. The doctor judges this server’s LAN-only ports against them.';
export const ROOTS_NONE = 'not reported yet';

const CONTROL =
  'flex w-full rounded border border-border bg-surface px-3 py-2 font-mono text-sm text-text placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50';

type Field = 'name' | 'nets' | 'schedule';

/** The sheet's field a refusal's `field` names, if shown for this kind of server. */
function fieldOf(field: string | undefined, prim: boolean, cluster: boolean): Field | undefined {
  if (!field) return undefined;
  if (field === 'name') return prim ? undefined : 'name';
  if (field === 'local_networks' || field.startsWith('local_networks.')) return prim || cluster ? undefined : 'nets';
  if (field === 'backup_schedule' || field.startsWith('backup_schedule.')) return cluster ? undefined : 'schedule';
  return undefined;
}

/** The draft of what the Hub holds (the old detailHtml's defaults: no schedule = off at 00:00). */
export function draftOf(d: ServerDetail): SettingsDraft {
  const b = d.backup_schedule || { mode: 'off', hour: 0, weekday: 0 };
  return {
    name: d.name ?? '',
    nets: (d.local_networks || []).join('\n'),
    netsDefault: !!d.local_networks_default,
    mode: b.mode,
    hour: b.hour,
    weekday: b.weekday,
  };
}

/**
 * What a draft would send, compared key by key: Local networks is one
 * change (the default, or the box), the weekday counts for weekly only.
 */
function norm(d: SettingsDraft): Record<string, unknown> {
  return {
    name: d.name,
    nets: d.netsDefault ? '\0default' : d.nets,
    mode: d.mode,
    hour: String(d.hour),
    weekday: d.mode === 'weekly' ? String(d.weekday) : '0',
  };
}

function countChanges(a: SettingsDraft, b: SettingsDraft): number {
  const x = norm(a);
  const y = norm(b);
  return Object.keys(x).filter((k) => x[k] !== y[k]).length;
}

const subLine = (d: ServerDetail | undefined, id: string) =>
  id === 'primary' ? 'primary · scheduled backups' : id + ' · ' + (d && isClusterNode(d) ? 'cluster node' : 'worker') + ' · settings';

export function ServerSettingsSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const wide = useMediaQuery('(min-width: 768px)');
  const q = useServer(id);
  const d = q.data;
  const busyRef = React.useRef(false);
  const ask = useLeaveAsk();
  const close = React.useCallback(async () => {
    if (busyRef.current) return;
    if (await ask()) onClose();
  }, [ask, onClose]);

  let body: React.ReactNode;
  if (d) body = <SettingsForm d={d} onDone={onClose} onCancel={() => void close()} busyRef={busyRef} />;
  else if (q.isError)
    body = (
      <p role="alert" className="text-sm text-danger-text [overflow-wrap:anywhere]">
        The server couldn&apos;t be loaded: {q.error.message}
      </p>
    );
  else body = <p className="text-sm text-text-muted">Loading…</p>;

  return (
    <Sheet
      open
      onOpenChange={(o) => {
        if (!o) void close();
      }}
    >
      <SheetContent
        side={wide ? 'right' : 'bottom'}
        className={cn('flex flex-col gap-4 overflow-y-auto', wide ? 'w-full! sm:max-w-[560px]!' : 'h-dvh max-h-dvh')}
      >
        <SheetHeader className="pr-10 text-left">
          <SheetTitle className="[overflow-wrap:anywhere]">{d ? d.name || d.id : id}</SheetTitle>
          <SheetDescription className="[overflow-wrap:anywhere]">{subLine(d, id)}</SheetDescription>
        </SheetHeader>
        {body}
      </SheetContent>
    </Sheet>
  );
}

function FieldErr({ id, field, msg }: { id: string; field: Field; msg?: string }) {
  if (!msg) return null;
  return (
    <p id={id} role="alert" data-srv-err={field} className="text-sm text-danger-text [overflow-wrap:anywhere]">
      {msg}
    </p>
  );
}

function SettingsForm({
  d,
  onDone,
  onCancel,
  busyRef,
}: {
  d: ServerDetail;
  onDone: () => void;
  onCancel: () => void;
  busyRef: React.MutableRefObject<boolean>;
}) {
  const qc = useQueryClient();
  const canWrite = useCanWrite();
  const prim = isPrimary(d);
  const cluster = isClusterNode(d);
  const ids = { name: React.useId(), nets: React.useId(), netsHint: React.useId(), err: React.useId(), ro: React.useId() };
  const card = useCardDraft<SettingsDraft>(draftOf(d), {
    guardKey: 'server-settings:' + d.id,
    guardName: (d.name || d.id) + '’s settings',
    count: countChanges,
  });
  const draft = card.draft;
  const [saving, setSaving] = React.useState(false);
  const [refusal, setRefusal] = React.useState<{ at?: Field; r: Refusal } | null>(null);

  const set = (patch: Partial<SettingsDraft>) => {
    setRefusal(null);
    card.set(patch);
  };

  const invalid = !cluster && scheduleProblem(draft) !== '';

  const save = async () => {
    if (!canWrite || saving || invalid) return;
    setRefusal(null);
    setSaving(true);
    busyRef.current = true;
    try {
      await unwrap(
        await api.PUT('/api/servers/{id}/settings', {
          params: { path: { id: d.id } },
          // The old readDetail's keys only (absent = unchanged), as the Hub reads them.
          body: readSettings(draft, prim, cluster) as ServerSettingsBody,
        })
      );
    } catch (err) {
      busyRef.current = false;
      setSaving(false);
      void invalidateSettingsCounts(qc);
      const r = shownRefusal(err);
      if (r) setRefusal({ at: fieldOf(r.field, prim, cluster), r });
      return;
    }
    busyRef.current = false;
    card.saved(draft);
    toast.success(SAVED);
    void invalidateServers(qc);
    onDone();
  };

  const errAt = (f: Field) => (refusal && refusal.at === f ? refusal.r.text : undefined);
  const errId = (f: Field) => ids.err + '-' + f;
  const ro = !canWrite;

  const nameField = (
    <div className="space-y-1">
      <label htmlFor={ids.name} className="text-sm font-medium">
        Name
      </label>
      <Input
        id={ids.name}
        data-srv-name=""
        maxLength={64}
        autoComplete="off"
        value={draft.name}
        readOnly={ro}
        aria-invalid={errAt('name') ? true : undefined}
        aria-describedby={errAt('name') ? errId('name') : undefined}
        onChange={(e) => set({ name: e.target.value })}
      />
      <FieldErr id={errId('name')} field="name" msg={errAt('name')} />
    </div>
  );

  return (
    <div data-srv-settings={d.id} {...(cluster ? { 'data-srv-cluster': '' } : {})} className="flex min-w-0 flex-1 flex-col gap-5">
      {cluster ? (
        <>
          {nameField}
          <p className="text-sm text-text-muted [overflow-wrap:anywhere]">
            {(d.role || '') + ' · ' + (d.class || '') + ' · site ' + (d.site || 'main') + (d.mesh_ip ? ' · mesh ' + d.mesh_ip : '')}
          </p>
        </>
      ) : (
        <>
          {!prim ? (
            <>
              {nameField}
              <fieldset className="min-w-0 space-y-2">
                <legend className="mb-2 text-sm font-medium">Local networks</legend>
                <label className="inline-flex items-center gap-2 text-sm" style={{ minHeight: 'var(--pc-touch)' }}>
                  <input
                    type="checkbox"
                    data-srv-nets-default=""
                    className="h-5 w-5"
                    checked={draft.netsDefault}
                    disabled={ro}
                    onChange={(e) => set({ netsDefault: e.target.checked })}
                  />
                  <span>Use the default list</span>
                </label>
                <textarea
                  id={ids.nets}
                  data-srv-nets=""
                  aria-label="Local networks"
                  rows={4}
                  spellCheck={false}
                  className={CONTROL}
                  value={draft.nets}
                  disabled={draft.netsDefault}
                  readOnly={ro}
                  aria-invalid={errAt('nets') ? true : undefined}
                  aria-describedby={[ids.netsHint, errAt('nets') ? errId('nets') : ''].filter(Boolean).join(' ')}
                  onChange={(e) => set({ nets: e.target.value })}
                />
                <p id={ids.netsHint} className="text-xs text-text-muted">
                  {NETS_HINT}
                </p>
                <FieldErr id={errId('nets')} field="nets" msg={errAt('nets')} />
                <p data-srv-roots="" className="text-sm text-text-muted [overflow-wrap:anywhere]">
                  Folder roots (set on the server: <Mono>PORTCULLIS_WORKER_BIND_ROOTS</Mono>):{' '}
                  {(d.bind_roots || []).length
                    ? (d.bind_roots || []).map((r, i) => (
                        <React.Fragment key={i}>
                          {i ? ', ' : null}
                          <Mono>{r}</Mono>
                        </React.Fragment>
                      ))
                    : ROOTS_NONE}
                </p>
              </fieldset>
            </>
          ) : null}
          <ScheduleField value={draft} onChange={set} disabled={ro} error={errAt('schedule')} />
          {(d.instances || []).length ? (
            <p data-srv-instances="" className="text-sm text-text-muted [overflow-wrap:anywhere]">
              Instances:{' '}
              {d.instances.map((x, i) => (
                <React.Fragment key={x + i}>
                  {i ? ', ' : null}
                  <Mono>{x}</Mono>
                </React.Fragment>
              ))}
            </p>
          ) : null}
        </>
      )}
      <ReadOnlyReasonScope id={ro ? ids.ro : ''}>
        <div className="mt-auto space-y-2">
          {ro ? (
            <p id={ids.ro} className="text-xs text-text-muted">
              {READ_ONLY_REASON}
            </p>
          ) : null}
          <CardFooter
            changes={card.changes}
            stale={card.stale}
            invalid={invalid}
            saving={saving}
            onSave={() => void save()}
            onDiscard={onCancel}
            discardLabel="Cancel"
            saveProps={{ 'data-srv-act': 'save' }}
            discardProps={{ 'data-srv-act': 'cancel' }}
            error={refusal && !refusal.at ? refusal.r : null}
          />
        </div>
      </ReadOnlyReasonScope>
    </div>
  );
}
