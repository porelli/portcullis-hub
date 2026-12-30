'use client';

/**
 * <HostSettingsSheet server name view onClose>: host care's settings for
 * one server (contract §21.3, §21.16) in a sheet (full screen below md).
 *
 * - It starts from the Hub's settings the host hasn't applied yet, else the
 *   host's effective ones, else the defaults (formOf).
 * - Mode A / B / C (radios, each with one line of what it does); the window:
 *   the days (checkboxes), the start (HH:MM, the server's zone), the length
 *   (60–360 minutes in steps of 30; a length outside the steps, written by
 *   the CLI, is kept as an extra choice); the grace period (1–90 days); the
 *   updates (security only / all).
 * - Save PUTs exactly bodyOf(form). Done: the toast, the sheet closes, the
 *   status is read again. A 400 says the reason id in words
 *   (refusalWords); a 409 (host care off) the Hub's text; both stay in the
 *   sheet (role="alert").
 * - A stale or unreadable status (or a failed last read) warns as the
 *   reboot dialog does (data-hc-sheet-stale), and says when the form shows
 *   only the defaults. With nothing known the Hub refuses the save (409).
 * - Save is off while the form can't be sent (formProblem says why), and
 *   while impersonating (a <Button write>: READ_ONLY_REASON).
 */
import * as React from 'react';
import { ApiError } from '@portcullis/api';
import {
  Button,
  Input,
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
import { KUBE_SETTINGS_LINE, type HostCareModel, type HostCareView } from '../../../lib/host-care/model';
import { useSaveHostSettings } from '../../../lib/host-care/queries';
import { shownRefusal } from '../../../lib/hub-settings/refusal';
import { staleWarning } from './reboot-dialog';
import {
  DAYS,
  LENGTHS,
  MODES,
  bodyOf,
  formOf,
  formProblem,
  lengthWords,
  refusalWords,
  sortDays,
  type Day,
  type SettingsForm,
} from '../../../lib/host-care/settings-form';

export const SAVED = 'Saved. Host care applies the settings on its next run.';

const CONTROL =
  'flex rounded border border-border bg-surface px-3 py-2 text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50';
const CHOICE = 'flex min-w-0 items-start gap-2 text-sm';
const TOUCH = { minHeight: 'var(--pc-touch)' };

export interface HostSettingsSheetProps {
  server: string;
  name: string;
  view: HostCareView;
  model: HostCareModel;
  /** A Kubernetes node: the settings are the cluster's (§21.16). */
  kube?: boolean;
  /** The last read failed: what the card shows is old. */
  failed?: boolean;
  onClose: () => void;
}

/** Said under the unreadable warning while nothing better than the defaults is known. */
export const DEFAULTS_SHOWN = "The form shows the defaults, not this server's settings.";

/** The sheet's stale or unreadable warning (as the reboot dialog's), null otherwise. */
export function sheetWarning(view: HostCareView, model: HostCareModel, failed = false): string | null {
  const status = model.state === 'unreadable' ? null : view.status;
  const w = staleWarning(model, status, failed, 'settings');
  if (!w) return null;
  const known = view.pending_settings ?? view.status?.settings.effective;
  return model.state === 'unreadable' && !known ? `${w} ${DEFAULTS_SHOWN}` : w;
}

/** A refusal in words: a 400 by its reason id, anything else as the Hub said it. */
export function settingsRefusal(err: unknown): string | null {
  const r = shownRefusal(err);
  if (!r) return null;
  if (err instanceof ApiError && err.status === 400) return refusalWords(r.text);
  return r.text;
}

export function HostSettingsSheet({ server, name, view, model, kube = false, failed = false, onClose }: HostSettingsSheetProps) {
  const warning = sheetWarning(view, model, failed);
  const wide = useMediaQuery('(min-width: 768px)');
  const canWrite = useCanWrite();
  // Kubernetes: the settings are the cluster's, so every node's card reloads.
  const save = useSaveHostSettings(server, kube);
  const [form, setForm] = React.useState<SettingsForm>(() => formOf(view));
  const [error, setError] = React.useState('');
  const ids = {
    mode: React.useId(),
    days: React.useId(),
    start: React.useId(),
    length: React.useId(),
    grace: React.useId(),
    updates: React.useId(),
    problem: React.useId(),
    zone: React.useId(),
  };
  const ro = !canWrite;
  const problem = formProblem(form);
  // Kubernetes: the zone nodeadm pinned for this node's window (P6).
  const tz = (kube && view.zone) || view.status?.tz;
  const lengths = LENGTHS.includes(form.minutes) ? LENGTHS : [...LENGTHS, form.minutes].sort((a, b) => a - b);

  const set = (patch: Partial<SettingsForm>) => {
    setError('');
    setForm((f) => ({ ...f, ...patch }));
  };
  const toggleDay = (d: Day, on: boolean) =>
    set({ days: sortDays(on ? [...form.days.filter((x) => x !== d), d] : form.days.filter((x) => x !== d)) });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (ro || problem || save.isPending) return;
    setError('');
    save.mutate(bodyOf(form), {
      onSuccess: () => {
        toast.success(SAVED);
        onClose();
      },
      onError: (err) => setError(settingsRefusal(err) ?? ''),
    });
  };

  return (
    <Sheet open onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <SheetContent
        side={wide ? 'right' : 'bottom'}
        className={cn('flex flex-col gap-4 overflow-y-auto', wide ? 'w-full! sm:max-w-[560px]!' : 'h-dvh max-h-dvh')}
      >
        <SheetHeader className="pr-10 text-left">
          <SheetTitle className="[overflow-wrap:anywhere]">Host care on {name}</SheetTitle>
          <SheetDescription>
            How host care updates and reboots this server. The host applies new settings on its next run.
          </SheetDescription>
          {kube ? (
            <p data-hc-sheet-cluster="" className="text-sm font-medium">
              {KUBE_SETTINGS_LINE} Nodes reboot one at a time, in nodeadm&apos;s maintenance window.
            </p>
          ) : null}
        </SheetHeader>
        {warning ? (
          <p data-hc-sheet-stale="" className="rounded border border-warn/40 bg-warn/10 px-3 py-2 text-sm [overflow-wrap:anywhere]">
            {warning}
          </p>
        ) : null}
        <form data-hc-settings-form={server} onSubmit={submit} className="flex min-w-0 flex-1 flex-col gap-5">
          <fieldset className="min-w-0 space-y-2">
            <legend id={ids.mode} className="mb-2 text-sm font-medium">
              Mode
            </legend>
            {MODES.map((m) => (
              <label key={m.id} className={CHOICE} style={TOUCH}>
                <input
                  type="radio"
                  name={ids.mode}
                  value={m.id}
                  className="mt-0.5 h-5 w-5 shrink-0"
                  checked={form.mode === m.id}
                  disabled={ro}
                  onChange={() => set({ mode: m.id })}
                />
                <span className="min-w-0">
                  <span className="font-semibold">{m.label}</span> <span className="text-text-muted">{m.line}</span>
                </span>
              </label>
            ))}
          </fieldset>

          <fieldset className="min-w-0 space-y-3">
            <legend className="mb-2 text-sm font-medium">Maintenance window</legend>
            <div role="group" aria-labelledby={ids.days} className="space-y-1">
              <span id={ids.days} className="text-sm">
                Days
              </span>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {DAYS.map((d) => (
                  <label key={d.id} className="inline-flex items-center gap-2 text-sm" style={TOUCH}>
                    <input
                      type="checkbox"
                      className="h-5 w-5"
                      checked={form.days.includes(d.id)}
                      disabled={ro}
                      onChange={(e) => toggleDay(d.id, e.target.checked)}
                    />
                    {d.label}
                  </label>
                ))}
              </div>
            </div>
            <div className="flex flex-wrap gap-4">
              <div className="space-y-1">
                <label htmlFor={ids.start} className="block text-sm">
                  Start
                </label>
                <Input
                  id={ids.start}
                  type="time"
                  className="w-36"
                  value={form.start}
                  disabled={ro}
                  aria-describedby={ids.zone}
                  onChange={(e) => set({ start: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor={ids.length} className="block text-sm">
                  Length
                </label>
                <select
                  id={ids.length}
                  className={cn(CONTROL, 'w-36')}
                  style={TOUCH}
                  value={String(form.minutes)}
                  disabled={ro}
                  onChange={(e) => set({ minutes: Number(e.target.value) })}
                >
                  {lengths.map((m) => (
                    <option key={m} value={String(m)}>
                      {lengthWords(m)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <p id={ids.zone} className="text-xs text-text-muted">
              {tz ? `In the server’s time zone (${tz}).` : 'In the server’s time zone.'}
            </p>
          </fieldset>

          <div className="space-y-1">
            <label htmlFor={ids.grace} className="block text-sm font-medium">
              Grace period (days)
            </label>
            <Input
              id={ids.grace}
              type="number"
              inputMode="numeric"
              min={1}
              max={90}
              step={1}
              className="w-36"
              value={form.grace}
              disabled={ro}
              aria-describedby={problem ? ids.problem : undefined}
              onChange={(e) => set({ grace: e.target.value })}
            />
            <p className="text-xs text-text-muted">How long a pending reboot waits before mode C reboots, or mode B warns.</p>
          </div>

          <fieldset className="min-w-0 space-y-1">
            <legend id={ids.updates} className="mb-2 text-sm font-medium">
              Automatic updates
            </legend>
            {(
              [
                { id: 'security', label: 'Security updates only' },
                { id: 'all', label: 'All updates' },
              ] as const
            ).map((u) => (
              <label key={u.id} className="flex items-center gap-2 text-sm" style={TOUCH}>
                <input
                  type="radio"
                  name={ids.updates}
                  value={u.id}
                  className="h-5 w-5"
                  checked={form.updates === u.id}
                  disabled={ro}
                  onChange={() => set({ updates: u.id })}
                />
                {u.label}
              </label>
            ))}
          </fieldset>

          <div className="mt-auto space-y-2">
            {problem ? (
              <p id={ids.problem} className="text-sm text-text-muted">
                {problem}
              </p>
            ) : null}
            {error ? (
              <p role="alert" className="text-sm text-danger-text [overflow-wrap:anywhere]">
                {error}
              </p>
            ) : null}
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" onClick={onClose} disabled={save.isPending}>
                Cancel
              </Button>
              <Button type="submit" write disabled={!!problem} aria-disabled={save.isPending || undefined}>
                Save
              </Button>
            </div>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
