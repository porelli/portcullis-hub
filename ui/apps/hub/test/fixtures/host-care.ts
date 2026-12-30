/**
 * Host care fixtures (contract §21.6, §21.16): a primary in mode C with
 * nothing to do. written_at and read_at are 1 minute apart. Tests override
 * the parts they need.
 */
import type { HostCareStatus, HostCareView } from '../../lib/host-care/model';

export const WRITTEN_AT = '2026-04-20T09:00:00Z';
export const READ_AT = '2026-04-20T09:01:00Z';

export type StatusOver = Partial<Omit<HostCareStatus, 'reboot' | 'updates' | 'settings' | 'kernel'>> & {
  reboot?: Partial<HostCareStatus['reboot']>;
  updates?: Partial<HostCareStatus['updates']>;
  settings?: Partial<HostCareStatus['settings']>;
  kernel?: Partial<HostCareStatus['kernel']>;
};

export function status(over: StatusOver = {}): HostCareStatus {
  const { reboot, updates, settings, kernel, ...rest } = over;
  return {
    v: 1,
    server: 'primary',
    carrier: 'primary',
    written_at: WRITTEN_AT,
    version: '0.1.0',
    tz: 'Europe/Rome',
    boot_id: '6c1f0e9a2b3d4c5e8f7a6b5c4d3e2f10',
    uptime_seconds: 1929192,
    os: {
      id: 'debian', version_id: '13', pretty_name: 'Debian GNU/Linux 13 (trixie)', family: 'debian',
      eol_date: '2030-06-30', eol_state: 'supported', next_step: null,
    },
    settings: {
      source: 'hub', seq: 7,
      effective: { mode: 'C', window: { days: ['sun'], start: '03:00', minutes: 120 }, grace_days: 14, updates: 'security' },
      refused: null,
      ...settings,
    },
    updates: {
      tool: 'unattended-upgrades', security_pending: 0, other_pending: 0, held: [],
      checked_at: WRITTEN_AT, auto_last_run_at: WRITTEN_AT, auto_last_result: 'ok',
      ...updates,
    },
    reboot: {
      required: false, since: null, reasons: [], running_kernel: '6.12.74-amd64', newest_kernel: '6.12.74-amd64',
      services: [], window_next: null, scheduled: null, postponed: null, hold: null, last: null, request: null,
      ...reboot,
    },
    checks: [
      { id: 'run', severity: 'ok', text: 'the run finished', value: 0 },
      { id: 'disk_root', severity: 'ok', text: '42 % free', value: 0.42 },
    ],
    kernel: { groups: [], dropped: 0, since: WRITTEN_AT, ...kernel },
    fixes: [],
    maintenance: null,
    ...rest,
  };
}

export function view(over: Partial<HostCareView> = {}): HostCareView {
  return {
    server: 'primary',
    state: 'on',
    status: status(),
    read_at: READ_AT,
    pending_settings: null,
    pending_request: null,
    last_off: null,
    zone: null,
    windows: [],
    fresh_auth: null,
    ...over,
  };
}
