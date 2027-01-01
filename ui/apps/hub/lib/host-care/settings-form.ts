/**
 * The host care settings form (contract §21.3, §21.16):
 * - it starts from the Hub's last written settings the host hasn't taken
 *   yet, else the host's effective ones, else §21.3's defaults;
 * - it sends exactly {mode, window: {days, start, minutes}, grace_days,
 *   updates}, the days in the host's order (Monday first);
 * - a 400's reason id is said in words; any other text as the Hub said it.
 */
import type { HostCareSettingsInput, HostCareView } from './model';

export type Day = HostCareSettingsInput['window']['days'][number];
export type Mode = HostCareSettingsInput['mode'];
export type Updates = HostCareSettingsInput['updates'];

export const DAYS: readonly { id: Day; label: string }[] = [
  { id: 'mon', label: 'Mon' },
  { id: 'tue', label: 'Tue' },
  { id: 'wed', label: 'Wed' },
  { id: 'thu', label: 'Thu' },
  { id: 'fri', label: 'Fri' },
  { id: 'sat', label: 'Sat' },
  { id: 'sun', label: 'Sun' },
];

export const MODES: readonly { id: Mode; label: string; line: string }[] = [
  { id: 'A', label: 'A', line: 'Reboots in the window whenever a reboot is needed.' },
  { id: 'B', label: 'B', line: 'Never reboots on its own: it reminds you, and you reboot from here.' },
  { id: 'C', label: 'C', line: 'Reminds you, then reboots in the first window after the grace period.' },
];

/** §21.3's defaults (the CLI's enable; what the form starts from). */
export const DEFAULT_SETTINGS: HostCareSettingsInput = {
  mode: 'C',
  window: { days: ['sun'], start: '03:00', minutes: 120 },
  grace_days: 14,
  updates: 'security',
};

/** The window's lengths, 60 to 360 minutes in steps of 30. */
export const LENGTHS: readonly number[] = Array.from({ length: 11 }, (_, i) => 60 + i * 30);

export interface SettingsForm {
  mode: Mode;
  days: Day[];
  start: string;
  minutes: number;
  /** As typed. */
  grace: string;
  updates: Updates;
}

const order = (d: Day) => DAYS.findIndex((x) => x.id === d);
export const sortDays = (days: readonly Day[]): Day[] => [...days].sort((a, b) => order(a) - order(b));

/** "1 h", "1 h 30 min". */
export function lengthWords(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? `${h} h` : '', m ? `${m} min` : ''].filter(Boolean).join(' ') || '0 min';
}

/** The form's first values: pending, else effective, else the defaults. */
export function formOf(v: HostCareView | null | undefined): SettingsForm {
  const s = v?.pending_settings ?? v?.status?.settings.effective ?? DEFAULT_SETTINGS;
  return {
    mode: s.mode,
    days: sortDays(s.window.days),
    start: s.window.start,
    minutes: s.window.minutes,
    grace: String(s.grace_days),
    updates: s.updates,
  };
}

const START_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

/** Why the form can't be sent ('' when it can). */
export function formProblem(f: SettingsForm): string {
  if (f.days.length < 1 || f.days.length > 7) return 'Pick at least one day.';
  if (!START_RE.test(f.start)) return 'Pick a start time from 00:00 to 23:59.';
  if (!Number.isInteger(f.minutes) || f.minutes < 60 || f.minutes > 360) return 'The length is 60 to 360 minutes.';
  const g = f.grace.trim();
  if (!/^\d+$/.test(g) || Number(g) < 1 || Number(g) > 90) return 'The grace period is 1 to 90 days.';
  return '';
}

/** The strict PUT body, its keys in the contract's order. */
export function bodyOf(f: SettingsForm): HostCareSettingsInput {
  return {
    mode: f.mode,
    window: { days: sortDays(f.days), start: f.start, minutes: f.minutes },
    grace_days: Number(f.grace.trim()),
    updates: f.updates,
  };
}

/** §21.3's reader ids, in words. */
const REASONS: Record<string, string> = {
  bad_version: 'the settings version is not 1',
  bad_seq: 'the settings number is out of range',
  bad_mode: 'the mode must be A, B or C',
  bad_days: 'the window needs 1 to 7 days from Monday to Sunday',
  duplicate_day: 'a day is in the window twice',
  bad_start: 'the start must be a time from 00:00 to 23:59',
  bad_minutes: 'the length must be 60 to 360 minutes',
  bad_grace: 'the grace period must be 1 to 90 days',
  bad_updates: 'updates must be security or all',
  bad_time: "the Hub's clock gave a time it can't write",
  bad_actor: "your user name can't be recorded as the settings' author",
};

/** A 400's text with its reason id in words; any other text as it is. */
export function refusalWords(text: string): string {
  const m = /\b(bad_[a-z_]+|duplicate_day)\b/.exec(text);
  const words = m ? REASONS[m[1]!] : undefined;
  return words ? `The Hub refused the settings: ${words}.` : text;
}

/** "Mode C · window Sun 03:00 for 2 h · grace 14 days · security updates". */
export function settingsWords(s: HostCareSettingsInput): string {
  const days = sortDays(s.window.days)
    .map((d) => DAYS[order(d)]?.label ?? d)
    .join(', ');
  const grace = s.grace_days === 1 ? '1 day' : `${s.grace_days} days`;
  const updates = s.updates === 'all' ? 'all updates' : 'security updates';
  return `Mode ${s.mode} · window ${days} ${s.window.start} for ${lengthWords(s.window.minutes)} · grace ${grace} · ${updates}`;
}
