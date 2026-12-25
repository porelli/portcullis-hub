'use client';

/**
 * <ScheduleField value onChange disabled? error?> (was the old detailHtml's
 * mode / hour / weekday controls, web/servers.js; the Servers mockup's
 * "Scheduled backups"): one server's scheduled backups, in the Hub's time
 * zone (Review Focus 4).
 *
 * - A fieldset "Scheduled backups": a segmented Off / Daily / Weekly
 *   (data-srv-mode on the radiogroup, one native radio per mode), then
 *   "On" with the weekday select (data-srv-weekday, Sunday = 0; weekly
 *   only) and "At" with the hour select 00:00–23:00 (data-srv-hour,
 *   values 0–23).
 * - The hour is the Hub's hour as given: never converted to the browser's
 *   zone. An hour (or weekday) outside the lists shows as "—" and the
 *   field says to pick one (the sheet keeps Save off: it can't be sent).
 * - Under them: "The Hub’s time zone (<session.time_zone>). Every instance
 *   on this server is backed up; the results are on the Backups page.",
 *   the Backups page a link to /backups/.
 * - disabled (impersonating): every control is off, the values still show.
 * - error: a refusal naming the schedule, under it (role="alert").
 */
import * as React from 'react';
import Link from 'next/link';
import type { BackupSchedule } from '@portcullis/api';
import { cn } from '@portcullis/ui';
import { useHubTime } from '../../../lib/time/hub-time';
import { WEEKDAYS } from '../../../lib/hub-settings/servers/model';

export type ScheduleValue = { mode: BackupSchedule['mode']; hour: number | string; weekday: number | string };

export const MODES: readonly { mode: BackupSchedule['mode']; label: string }[] = [
  { mode: 'off', label: 'Off' },
  { mode: 'daily', label: 'Daily' },
  { mode: 'weekly', label: 'Weekly' },
];

export const HOURS: readonly number[] = Array.from({ length: 24 }, (_, h) => h);

/** "04:00". */
export const hourText = (h: number) => String(h).padStart(2, '0') + ':00';

export const HOUR_PICK = 'Pick an hour from 00:00 to 23:00.';
export const WEEKDAY_PICK = 'Pick a weekday.';

/** A whole number in [lo, hi], or null. */
function inRange(v: number | string, lo: number, hi: number): number | null {
  const s = String(v).trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return n >= lo && n <= hi ? n : null;
}

/** The hour as sent (0–23), or null when it can't be. */
export const validHour = (v: number | string) => inRange(v, 0, 23);
/** The weekday as sent (0–6), or null when it can't be. */
export const validWeekday = (v: number | string) => inRange(v, 0, 6);

/** Why the schedule can't be sent ('' when it can): the hour, or a weekly schedule's weekday. */
export function scheduleProblem(v: ScheduleValue): string {
  if (validHour(v.hour) === null) return HOUR_PICK;
  if (v.mode === 'weekly' && validWeekday(v.weekday) === null) return WEEKDAY_PICK;
  return '';
}

const CONTROL =
  'flex rounded border border-border bg-surface px-3 py-2 text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50';

export interface ScheduleFieldProps {
  value: ScheduleValue;
  onChange: (patch: Partial<ScheduleValue>) => void;
  disabled?: boolean;
  /** A refusal that names the schedule. */
  error?: string;
}

export function ScheduleField({ value, onChange, disabled = false, error }: ScheduleFieldProps) {
  const { zone } = useHubTime();
  const ids = {
    legend: React.useId(),
    radio: React.useId(),
    weekday: React.useId(),
    hour: React.useId(),
    note: React.useId(),
    err: React.useId(),
  };
  const hour = validHour(value.hour);
  const weekday = validWeekday(value.weekday);
  const weekly = value.mode === 'weekly';
  const problem = scheduleProblem(value);
  const described = [ids.note, problem || error ? ids.err : undefined].filter(Boolean).join(' ');

  return (
    <fieldset className="min-w-0 space-y-3" data-srv-schedule="">
      <legend id={ids.legend} className="mb-2 text-sm font-medium">
        Scheduled backups
      </legend>
      <div
        role="radiogroup"
        aria-labelledby={ids.legend}
        aria-describedby={ids.note}
        data-srv-mode=""
        className="inline-flex flex-wrap overflow-hidden rounded border border-border"
      >
        {MODES.map((m) => (
          <label
            key={m.mode}
            className={cn(
              'inline-flex cursor-pointer items-center justify-center border-r border-border px-4 text-sm last:border-r-0',
              'has-[:checked]:bg-accent/15 has-[:checked]:font-medium has-[:checked]:text-text has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-focus has-[:focus-visible]:ring-inset',
              disabled && 'cursor-not-allowed opacity-60'
            )}
            style={{ minHeight: 'var(--pc-touch)' }}
          >
            <input
              type="radio"
              name={ids.radio}
              value={m.mode}
              checked={value.mode === m.mode}
              disabled={disabled}
              onChange={() => onChange({ mode: m.mode })}
              className="sr-only"
            />
            <span>{m.label}</span>
          </label>
        ))}
      </div>
      <div className="flex flex-wrap gap-3">
        {weekly ? (
          <div className="space-y-1">
            <label htmlFor={ids.weekday} className="block text-sm">
              On
            </label>
            <select
              id={ids.weekday}
              data-srv-weekday=""
              className={CONTROL}
              style={{ minHeight: 'var(--pc-touch)' }}
              value={weekday === null ? '' : String(weekday)}
              disabled={disabled}
              aria-invalid={weekday === null ? true : undefined}
              aria-describedby={described}
              onChange={(e) => onChange({ weekday: Number(e.target.value) })}
            >
              {weekday === null ? (
                <option value="" disabled>
                  —
                </option>
              ) : null}
              {WEEKDAYS.map((w, i) => (
                <option key={w} value={String(i)}>
                  {w}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        <div className="space-y-1">
          <label htmlFor={ids.hour} className="block text-sm">
            At
          </label>
          <select
            id={ids.hour}
            data-srv-hour=""
            className={CONTROL}
            style={{ minHeight: 'var(--pc-touch)' }}
            value={hour === null ? '' : String(hour)}
            disabled={disabled}
            aria-invalid={hour === null ? true : undefined}
            aria-describedby={described}
            onChange={(e) => onChange({ hour: Number(e.target.value) })}
          >
            {hour === null ? (
              <option value="" disabled>
                —
              </option>
            ) : null}
            {HOURS.map((h) => (
              <option key={h} value={String(h)}>
                {hourText(h)}
              </option>
            ))}
          </select>
        </div>
      </div>
      <p id={ids.note} data-srv-zone="" className="text-sm text-text-muted">
        The Hub’s time zone ({zone}). Every instance on this server is backed up; the results are on the{' '}
        <Link href="/backups/" className="text-accent underline-offset-2 hover:underline">
          Backups page
        </Link>
        .
      </p>
      {problem || error ? (
        <p id={ids.err} role="alert" data-srv-err="schedule" className="text-sm text-danger-text [overflow-wrap:anywhere]">
          {problem || error}
        </p>
      ) : null}
    </fieldset>
  );
}
