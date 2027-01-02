/**
 * The host care view model (contract §21.6, §21.16): one state line, the
 * reboot line, the checks, the kernel groups and the updates line, with
 * times in the server's zone and ages by the Hub's clock.
 */
import { describe, it, expect } from 'vitest';
import type { HostCareStatus, HostCareView } from '../lib/host-care/model';
import { READ_AT, WRITTEN_AT, status, view, type StatusOver } from './fixtures/host-care';
import { hasHostCare, KUBE_SETTINGS_LINE, rebootEarliestRun, severityTone, toHostCareModel } from '../lib/host-care/model';

const NOW = new Date(READ_AT);
const model = (over: Partial<HostCareView> = {}) => toHostCareModel(view(over), NOW, 'NAS');
const withStatus = (s: StatusOver) => model({ status: status(s) });

type Reboot = HostCareStatus['reboot'];
const required: Partial<Reboot> = { required: true, since: '2026-04-03T07:15:00Z', reasons: ['kernel', 'services'] };
const PENDING = 'Reboot pending since 3 Apr 2026 (a newer kernel is installed, services use old files)';
const scheduled = (kind: 'auto' | 'requested', announced_at: string | null = '2026-04-17T09:01:00Z') =>
  ({ at: '2026-04-26T01:00:00Z', kind, announced_at, sign_in_down: true });
const postponed = (reason: NonNullable<Reboot['postponed']>['reason'], until: string | null = '2026-04-26T01:00:00Z') =>
  ({ at: '2026-04-20T01:00:00Z', until, reason, text: 'the backup failed' });
const last = (at: string, by: 'hostcare' | 'other' = 'hostcare') => ({ at, by, result: 'healthy' as const, detail: '' });
const modeB = { effective: { mode: 'B' as const, window: { days: ['sun' as const], start: '03:00', minutes: 120 }, grace_days: 14, updates: 'all' as const } };

describe('host care model', () => {
  it('off shows one line and nothing else', () => {
    const m = model({ state: 'off', status: null });
    expect(m.state).toBe('off');
    expect(m.stateLine).toBe('Host care is off on NAS. To turn it on, run `./portcullis host enable` on that server.');
    expect(m).toMatchObject({
      staleText: null, rebootLine: null, pendingLine: null, updatesLine: null, requestLine: null,
      checks: [], kernelGroups: [], settings: null, pendingSettings: null, pendingRequest: null,
      earliestRun: null,
    });
  });

  it('unreadable says so, with no class and no guess', () => {
    const m = model({ state: 'unreadable', status: null });
    expect(m.stateLine).toBe("can't read host care's status");
    expect(m.rebootLine).toBeNull();
    expect(m.checks).toEqual([]);
  });

  it('unreadable still shows the Hub documents the host has not taken yet', () => {
    const pending_settings = {
      v: 1, seq: 8, mode: 'A' as const, window: { days: ['mon' as const], start: '01:00', minutes: 60 }, grace_days: 7,
      updates: 'all' as const, written_at: READ_AT, actor: 'alice',
    };
    const pending_request = { v: 1, id: '3f9a0c1d2e4b5a69', kind: 'reboot_now' as const, at: READ_AT, actor: 'alice' };
    const m = model({ state: 'unreadable', status: null, pending_settings, pending_request });
    expect(m.state).toBe('unreadable');
    expect(m.pendingSettings).toEqual(pending_settings);
    expect(m.pendingRequest).toEqual(pending_request);
    expect(m.rebootLine).toBeNull();
  });

  it('a status missing while on reads as unreadable', () => {
    expect(model({ status: null }).state).toBe('unreadable');
  });

  it('scheduled shows tz and announcement', () => {
    const m = withStatus({ reboot: { ...required, scheduled: scheduled('auto') } });
    expect(m.stateLine).toBe('on');
    expect(m.rebootLine).toBe('Scheduled for 26 Apr 2026, 03:00 CEST — announced 3 days ago');
    expect(m.pendingLine).toBe(PENDING);
    const n = withStatus({ reboot: { ...required, scheduled: scheduled('auto', null) } });
    expect(n.rebootLine).toBe('Scheduled for 26 Apr 2026, 03:00 CEST');
  });

  it('a zone Intl rejects falls back to UTC', () => {
    const m = withStatus({ tz: 'Nowhere/Here', reboot: { ...required, scheduled: scheduled('auto', null) } });
    expect(m.rebootLine).toBe('Scheduled for 26 Apr 2026, 01:00 UTC');
  });

  it('a pending reboot alone is one line', () => {
    const m = withStatus({ reboot: required });
    expect(m.rebootLine).toBe(PENDING);
    expect(m.pendingLine).toBeNull();
  });

  it('nothing to reboot has no reboot line', () => {
    expect(model().rebootLine).toBeNull();
  });

  it('postponed names the reason and next try', () => {
    const m = withStatus({ reboot: { ...required, scheduled: scheduled('auto'), postponed: postponed('backup_failed') } });
    expect(m.rebootLine).toBe('Postponed: the backup failed; next try 26 Apr 2026, 03:00 CEST');
    const n = withStatus({ reboot: { ...required, postponed: postponed('operation_running', null) } });
    expect(n.rebootLine).toBe('Postponed: the backup failed');
  });

  const request = (state: 'accepted' | 'done' | 'refused' | 'expired', kind: 'reboot_now' | 'reboot_window' = 'reboot_now') =>
    ({ id: '3f9a0c1d2e4b5a69', kind, state, text: '' });

  it('rate limited request says it waits for the 24 h limit', () => {
    const tail = '; the request runs after that, inside its validity';
    const lead = 'Waiting: at most one reboot per 24 hours, and this server rebooted ';
    const waiting = (l: Reboot['last']) =>
      withStatus({ reboot: { ...required, postponed: postponed('rate_limited'), last: l, request: request('accepted') } }).rebootLine;
    expect(waiting(last('2026-04-20T06:01:00Z'))).toBe(`${lead}3 hours ago${tail}`);
    expect(waiting(null)).toBe(`${lead}recently${tail}`);
    expect(waiting(last('2026-04-20T06:01:00Z', 'other'))).toBe(`${lead}recently${tail}`);
  });

  it('rate limited with no waiting request names the next try, not a request', () => {
    const lead = 'Waiting: at most one reboot per 24 hours, and this server rebooted ';
    const waiting = (over: Partial<Reboot>, until: string | null = '2026-04-26T01:00:00Z') =>
      withStatus({
        reboot: { ...required, postponed: postponed('rate_limited', until), last: last('2026-04-20T06:01:00Z'), ...over },
      }).rebootLine;
    const next = '; next try 26 Apr 2026, 03:00 CEST';
    expect(waiting({})).toBe(`${lead}3 hours ago${next}`);
    for (const state of ['done', 'refused', 'expired'] as const) {
      expect(waiting({ request: request(state) })).toBe(`${lead}3 hours ago${next}`);
    }
    expect(waiting({}, null)).toBe(`${lead}3 hours ago`);
    expect(waiting({ last: null })).toBe(`${lead}recently${next}`);
  });

  it('hold names clear-hold command', () => {
    const m = withStatus({
      reboot: {
        ...required, scheduled: scheduled('auto'), postponed: postponed('hold'),
        hold: { since: WRITTEN_AT, why: 'unhealthy after the reboot' },
      },
    });
    expect(m.rebootLine).toBe('Hold: unhealthy after the reboot. Run `sudo ./portcullis host clear-hold` on NAS');
  });

  it('mode B never says scheduled', () => {
    expect(withStatus({ settings: modeB, reboot: required }).rebootLine).toBe('Not scheduled: mode B reminds only');
    const m = withStatus({ settings: modeB, reboot: { ...required, scheduled: scheduled('auto') } });
    expect(JSON.stringify(m)).not.toMatch(/scheduled for/i);
  });

  it('a requested reboot shows as scheduled and requested, in mode B too', () => {
    for (const settings of [modeB, undefined]) {
      const m = withStatus({ settings, reboot: { ...required, scheduled: scheduled('requested') } });
      expect(m.rebootLine).toBe('Requested reboot scheduled for 26 Apr 2026, 03:00 CEST');
      expect(m.pendingLine).toBe(PENDING);
    }
  });

  it('mode B with a request shows the request, not "not scheduled"', () => {
    const m = withStatus({
      settings: modeB,
      reboot: { ...required, request: { id: '3f9a0c1d2e4b5a69', kind: 'reboot_now', state: 'accepted', text: '' } },
    });
    expect(m.rebootLine).toBe(PENDING);
    expect(m.requestLine).toBe('Requested reboot (now): accepted');
  });

  it('a request line carries the host text and never says a reboot now waits for the window', () => {
    const m = withStatus({
      reboot: { request: { id: '3f9a0c1d2e4b5a69', kind: 'reboot_window', state: 'refused', text: 'a hold is set' } },
    });
    expect(m.requestLine).toBe('Requested reboot (in the next window): refused: a hold is set');
  });

  it('a request kind a newer hostcare reports (§21.18) shows as it came, never as the next window', () => {
    type Req = NonNullable<Reboot['request']>;
    const m = withStatus({
      reboot: { request: { id: '3f9a0c1d2e4b5a69', kind: 'reboot_later' as Req['kind'], state: 'waiting' as Req['state'], text: '' } },
    });
    expect(m.requestLine).toBe('Requested reboot (reboot_later): waiting');
    expect(m.requestLine).not.toContain('window');
  });

  it('no settings yet is report only', () => {
    const m = withStatus({ settings: { source: 'none', seq: null, effective: null }, reboot: required });
    expect(m.rebootLine).toBe('Report only: no settings yet');
    expect(m.pendingLine).toBe(PENDING);
    expect(withStatus({ settings: { source: 'none', effective: null } }).rebootLine).toBe('Report only: no settings yet');
  });

  it('updates line lists pending counts and held packages', () => {
    const m = withStatus({
      updates: {
        security_pending: 2, other_pending: 11,
        held: [{ name: 'docker-ce', candidate: '1' }, { name: 'containerd.io', candidate: '2' }],
      },
    });
    expect(m.updatesLine).toBe('2 security, 11 other pending; held until the window: docker-ce, containerd.io');
    expect(model().updatesLine).toBe('0 security, 0 other pending');
  });

  it('held packages say when they are installed', () => {
    const updates = {
      security_pending: 2, other_pending: 11,
      held: [{ name: 'docker-ce', candidate: '1' }, { name: 'containerd.io', candidate: '2' }],
    };
    const line = (s: StatusOver) => withStatus({ updates, ...s }).updatesLine;
    const full = (how: string) => `2 security, 11 other pending; ${how}: docker-ce, containerd.io`;
    const modeA = { effective: { ...modeB.effective, mode: 'A' as const } };
    const none = { source: 'none' as const, effective: null };
    expect(line({ settings: modeA })).toBe(full('held until the window'));
    expect(line({ settings: modeB })).toBe(full('held until a reboot is requested'));
    expect(line({ settings: none })).toBe(full('held, not installed automatically'));
    for (const settings of [modeA, modeB, none]) {
      expect(line({ settings, reboot: { request: request('accepted') } })).toBe(full('held until the requested reboot'));
    }
    expect(line({ settings: modeB, reboot: { request: request('done') } })).toBe(full('held until a reboot is requested'));
    for (const settings of [modeA, modeB, none]) {
      expect(line({ settings, reboot: { request: request('accepted', 'reboot_window') } })).toBe(
        full('held until the requested reboot')
      );
    }
  });

  it('ok checks are not listed, the others carry their tone', () => {
    const m = withStatus({
      checks: [
        { id: 'run', severity: 'ok', text: 'the run finished', value: 0 },
        { id: 'disk_root', severity: 'critical', text: '2 % free', value: 0.02 },
        { id: 'os_eol', severity: 'note', text: 'soon', value: 51 },
        { id: 'failed_units', severity: 'warning', text: '1 failed unit', value: 1 },
      ],
    });
    expect(m.checks.map((c) => [c.id, c.tone])).toEqual([
      ['disk_root', 'danger'], ['os_eol', 'secondary'], ['failed_units', 'warn'],
    ]);
    expect(severityTone('ok')).toBe('success');
  });

  it('a value a newer hostcare adds (§21.18) reads as a warning and shows as it came', () => {
    type Check = HostCareStatus['checks'][number];
    const unknown = (v: string) => v as Check['severity'];
    const m = withStatus({
      checks: [
        { id: 'run', severity: 'ok', text: 'the run finished', value: 0 },
        { id: 'raid' as Check['id'], severity: unknown('degraded'), text: 'one disk missing', value: null },
      ],
      reboot: { ...required, reasons: ['kernel', 'firmware' as Reboot['reasons'][number]] } as Partial<Reboot>,
    });
    expect(m.checks.map((c) => [c.id, c.tone])).toEqual([['raid', 'warn']]);
    expect(severityTone(unknown('degraded'))).toBe('warn');
    expect(m.pendingLine ?? m.rebootLine).toContain('a newer kernel is installed, firmware');
  });

  it('kernel groups order and raw container id', () => {
    const g = (id: string, severity: 'note' | 'warning' | 'critical', last_at: string, container_id: string | null = null) => ({
      id, category: 'io_error' as const, subject: 'sda', container_id, severity, count: 1,
      first_at: last_at, last_at, sample: 'x',
    });
    const cid = 'abcdef0123456789'.repeat(4);
    const m = withStatus({
      kernel: {
        dropped: 3,
        groups: [
          g('note', 'note', '2026-04-20T08:00:00Z'),
          g('old-warn', 'warning', '2026-04-18T08:00:00Z'),
          g('crit', 'critical', '2026-04-01T08:00:00Z', cid),
          g('new-warn', 'warning', '2026-04-19T08:00:00Z'),
        ],
      },
    });
    expect(m.kernelGroups.map((k) => k.id)).toEqual(['crit', 'new-warn', 'old-warn', 'note']);
    expect(m.kernelGroups[0]).toMatchObject({ container: 'abcdef012345', tone: 'danger', lastAt: '1 Apr 2026, 10:00 CEST' });
    expect(m.kernelGroups[1]?.container).toBeNull();
    expect(m.kernelDropped).toBe(3);
  });

  it('stale after 2h by the Hub clock', () => {
    const at = (read_at: string) => model({ read_at });
    expect(at('2026-04-20T11:00:00Z').state).toBe('on');
    const m = at('2026-04-20T12:00:00Z');
    expect(m.state).toBe('stale');
    expect(m.stateLine).toBe('stale (3 hours)');
    expect(m.staleText).toBe("status is 3 hours old (by the Hub's clock)");
    expect(m.readAt).toBe('2026-04-20T12:00:00Z');
    // The Hub's answer decides, whatever the browser's clock says.
    expect(toHostCareModel(view(), new Date('2027-01-01T00:00:00Z')).state).toBe('on');
    expect(model({ state: 'stale' }).state).toBe('stale');
  });

  it('shows the Hub documents the host has not taken yet', () => {
    const pending_request = { v: 1, id: '3f9a0c1d2e4b5a69', kind: 'reboot_now' as const, at: WRITTEN_AT, actor: 'alice' };
    expect(model({ pending_request }).pendingRequest).toEqual(pending_request);
    const seen = status({ reboot: { request: { id: pending_request.id, kind: 'reboot_now', state: 'accepted', text: '' } } });
    expect(model({ pending_request, status: seen }).pendingRequest).toBeNull();
  });

  it('the earliest run is 24 h after a host care reboot, else none', () => {
    const run = (l: Reboot['last']) => rebootEarliestRun(status({ reboot: { last: l } }), NOW);
    expect(run(last('2026-04-20T06:00:00Z'))).toEqual(new Date('2026-04-21T06:00:00Z'));
    expect(run(last('2026-04-19T09:00:00Z'))).toBeNull();
    expect(run(last('2026-04-20T06:00:00Z', 'other'))).toBeNull();
    expect(run(null)).toBeNull();
    expect(rebootEarliestRun(null, NOW)).toBeNull();
    expect(withStatus({ reboot: { last: last('2026-04-20T06:00:00Z') } }).earliestRun).toBe('21 Apr 2026, 08:00 CEST');
  });

  it('worker ops_file_stale wording', () => {
    const stale = { ...postponed('ops_file_stale'), text: 'the running operations are not known' };
    const worker = (s: StatusOver) => model({ server: 'nas-garage', status: status({ server: 'nas-garage', carrier: 'worker', ...s }) });
    expect(worker({ reboot: { ...required, postponed: stale } }).rebootLine).toBe(
      "Postponed: the primary's Hub hasn't reached this server for over 10 minutes; next try 26 Apr 2026, 03:00 CEST"
    );
    // Any other reason keeps the host's words, and the primary keeps them for this one too.
    expect(worker({ reboot: { ...required, postponed: postponed('backup_failed', null) } }).rebootLine).toBe(
      'Postponed: the backup failed'
    );
    expect(withStatus({ reboot: { ...required, postponed: stale } }).rebootLine).toBe(
      'Postponed: the running operations are not known; next try 26 Apr 2026, 03:00 CEST'
    );
    // A Kubernetes node is no worker (its ops come through nodeadm): the host's words, and its own off line.
    const node = (over: Partial<HostCareView>) => toHostCareModel(view({ server: 'n2', ...over }), NOW, 'n2', { kube: true });
    expect(node({ status: status({ server: 'n2', carrier: 'kubernetes', reboot: { ...required, postponed: stale } }) }).rebootLine).toBe(
      'Postponed: the running operations are not known; next try 26 Apr 2026, 03:00 CEST'
    );
    expect(node({ state: 'off', status: null }).stateLine).not.toContain('On that server:');
  });

  it('older agent wording', () => {
    const m = model({ server: 'nas-garage', state: 'older_agent', status: null });
    expect(m.state).toBe('older_agent');
    expect(m.stateLine).toBe("This server's agent is older than the Hub: `./portcullis worker upgrade` on it");
    expect(m.rebootLine).toBeNull();
  });

  it('an offline worker says offline and when its status was last read, not stale', () => {
    // The Hub's answer for an offline worker is its last good read (read_at), kept as stale.
    const v = view({ server: 'nas-garage', state: 'stale', status: status({ server: 'nas-garage', carrier: 'worker' }) });
    const m = toHostCareModel(v, new Date(Date.parse(READ_AT) + 3 * 3_600_000), 'NAS', { offline: true });
    expect(m.offline).toBe(true);
    expect(m.state).toBe('stale');
    expect(m.stateLine).toBe('offline (last read 3 hours ago)');
    expect(m.staleText).toBe('NAS is offline: its status was last read 3 hours ago, at 20 Apr 2026, 11:01 CEST');
    expect(m.staleText).not.toMatch(/stale|old \(/);
    // A page clock behind the Hub's reads "just now", never "in …".
    expect(toHostCareModel(v, new Date(Date.parse(READ_AT) - 600_000), 'NAS', { offline: true }).stateLine).toBe(
      'offline (last read just now)'
    );
    // The rest of the last status stays.
    expect(m.settings).not.toBeNull();
    // Not offline (or the primary): the usual stale words.
    const online = toHostCareModel(v, NOW, 'NAS');
    expect(online.offline).toBe(false);
    expect(online.staleText).toMatch(/^status is .* old \(by the Hub's clock\)$/);
    expect(toHostCareModel(view({ state: 'stale' }), NOW, 'Primary', { offline: true }).offline).toBe(false);
    // A Kubernetes node is never an offline worker: its usual stale words.
    const node = toHostCareModel({ ...v, server: 'n2' }, NOW, 'n2', { kube: true, offline: true });
    expect(node.offline).toBe(false);
    expect(node.staleText).toMatch(/^status is .* old \(by the Hub's clock\)$/);
  });

  it('a worker that is off says where to enable it', () => {
    expect(model({ server: 'nas-garage', state: 'off', status: null }).stateLine).toBe(
      'Host care is off on NAS. On that server: `./portcullis host enable`'
    );
  });

  it('cards for the primary and ready or offline workers only', () => {
    const rows = [
      { id: 'primary', state: 'ready' },
      { id: 'ready-worker', kind: 'worker', state: 'ready' },
      { id: 'offline-worker', kind: 'worker', state: 'offline' },
      { id: 'enrolling-worker', kind: 'worker', state: 'enrolling' },
      { id: 'removing-worker', kind: 'worker', state: 'removing' },
      { id: 'revoked-worker', kind: 'worker', state: 'revoked' },
      { id: 'other-worker', kind: 'worker', state: 'something-new' },
      { id: 'n1', kind: 'cluster-node', state: 'ready' },
    ];
    expect(rows.filter(hasHostCare).map((r) => r.id)).toEqual(['primary', 'ready-worker', 'offline-worker']);
    // The primary whatever its row says: the fallback row when the list can't be read has no state.
    expect(hasHostCare({ id: 'primary' })).toBe(true);
  });
});

describe('host care model on Kubernetes (plan 05)', () => {
  const kubeStatus = (s: StatusOver = {}) =>
    status({ server: 'n2', carrier: 'kubernetes', maintenance: { state: 'none', until: null, why: null }, ...s });
  const kube = (over: Partial<HostCareView> = {}, nodes = 3) =>
    toHostCareModel(view({ server: 'n2', status: kubeStatus(), ...over }), NOW, 'n2', { kube: true, nodes });
  const OFF =
    'Host care is off on n2. To turn it on, run `sudo /usr/local/lib/portcullis/nodeagent hostcare enable` on that node ' +
    '(or `./portcullis host enable` on the install host, or join it with --hostcare).';

  it('kube wording', () => {
    expect(KUBE_SETTINGS_LINE).toBe('Settings apply to every node.');
    expect(kube({ state: 'off', status: null }).stateLine).toBe(OFF);
    const m = kube({ status: kubeStatus({ maintenance: { state: 'granted', until: '2026-04-20T11:00:00Z', why: null } }) });
    expect(m.kube).toBe(true);
    expect(m.maintenanceLine).toBe("Maintenance: nodeadm's window is open until 20 Apr 2026, 13:00 CEST");
    expect(kube({ status: kubeStatus({ maintenance: { state: 'wanted', until: null, why: null } }) }).maintenanceLine).toBe(
      "Maintenance: waiting for nodeadm's window"
    );
    expect(
      kube({ status: kubeStatus({ maintenance: { state: 'refused', until: null, why: 'outside the window' } }) }).maintenanceLine
    ).toBe('Maintenance: nodeadm refused the window: outside the window');
    expect(kube().maintenanceLine).toBeNull();
    const down = { reboot: { scheduled: { at: '2026-04-26T01:00:00Z', kind: 'auto' as const, announced_at: null, sign_in_down: true } } };
    expect(kube({ status: kubeStatus(down) }, 1).soloLine).toBe('Single-node cluster: sign-in is down during the reboot');
    expect(kube({ status: kubeStatus(down) }, 3).soloLine).toBe('Sign-in is down during this node’s reboot');
    expect(kube().soloLine).toBeNull();
    // Off Kubernetes none of it.
    const docker = model({ last_off: { actor: 'alice', at: READ_AT }, zone: 'UTC' });
    expect(docker).toMatchObject({ kube: false, zoneLine: null, offByLine: null, maintenanceLine: null, windows: [] });
    expect(model({ state: 'off', status: null }).stateLine).toContain('./portcullis host enable` on that server');
  });

  it('turned off by line', () => {
    const m = kube({ state: 'off', status: null, last_off: { actor: 'alice', at: '2026-04-19T10:00:00Z' } });
    expect(m.stateLine).toBe(OFF);
    expect(m.offByLine).toBe('Turned off by alice at 19 Apr 2026, 10:00 UTC');
    // A local off sets no last_off: the off text and the on-node command, no "Turned off by".
    const local = kube({ state: 'off', status: null, last_off: null });
    expect(local.stateLine).toBe(OFF);
    expect(local.offByLine).toBeNull();
    // An on node never shows it.
    expect(kube({ last_off: { actor: 'alice', at: '2026-04-19T10:00:00Z' } }).offByLine).toBeNull();
  });

  it('windows rows', () => {
    const m = kube({
      zone: 'Europe/Rome',
      windows: [
        { on_at: '2026-04-19T01:00:00Z', off_at: '2026-04-19T01:20:00Z', why: 'window' },
        { on_at: '2026-04-20T08:00:00Z', off_at: null, why: 'request' },
      ],
    });
    expect(m.windows).toEqual([
      { on: '19 Apr 2026, 03:00 CEST', off: '19 Apr 2026, 03:20 CEST', why: 'in its window', text: '19 Apr 2026, 03:00 CEST – 19 Apr 2026, 03:20 CEST, in its window' },
      { on: '20 Apr 2026, 10:00 CEST', off: null, why: 'for a reboot request', text: '20 Apr 2026, 10:00 CEST – still open, for a reboot request' },
    ]);
    expect(kube().windows).toEqual([]);
  });

  it('zone line', () => {
    expect(kube({ zone: 'Europe/Rome' }).zoneLine).toBe("Window times in Europe/Rome (from the node's first report)");
    expect(kube({ zone: null }).zoneLine).toBeNull();
    // The pinned zone, not the report's, times the windows.
    const m = kube({ zone: 'UTC', windows: [{ on_at: '2026-04-19T01:00:00Z', off_at: null, why: 'window' }] });
    expect(m.windows[0]?.on).toBe('19 Apr 2026, 01:00 UTC');
  });
});
