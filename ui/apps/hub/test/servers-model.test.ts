/**
 * Plan 7f Task 3: the Servers model (web/servers.js's bytes, scheduleText,
 * addBody, readDetail, the revoke/remove texts and stepsHtml) as pure
 * helpers, with the problem line worded from problem.code (never from the
 * error text) and times in the Hub's zone.
 */
import { describe, it, expect } from 'vitest';
import type { OpRecord, ServerView, ServersPage } from '@portcullis/api';
import { hubDate, shortHubDateTime } from '../lib/time/hub-time';
import {
  REMOVE_REFUSED,
  SERVER_NOTICE,
  STATE_BADGE,
  WEEKDAYS,
  addBody,
  bytes,
  clusterMode,
  engineText,
  freeText,
  lastContactText,
  problemWords,
  readSettings,
  removeRefused,
  removeText,
  revokeText,
  scheduleText,
  serverActions,
  serversStatus,
  siteNames,
  stateBadge,
  stepsRows,
} from '../lib/hub-settings/servers/model';

const NOW = Date.parse('2026-12-22T13:00:00Z');
const ZONE = 'Europe/Rome';
const short = (iso: string) => shortHubDateTime(iso, ZONE, NOW);
const date = (iso: string) => hubDate(iso, ZONE);

const srv = (over: Partial<ServerView> = {}): ServerView => ({
  id: 'nas',
  name: 'NAS',
  state: 'ready',
  runtime: 'docker',
  rootless: false,
  arch: 'amd64',
  cpus: 0,
  mem_bytes: 0,
  disk_total: 0,
  disk_free: 0,
  data_total: 0,
  data_free: 0,
  instances: [],
  problem: null,
  backup_schedule: { mode: 'off', hour: 0, weekday: 0 },
  ...over,
});
const PRIMARY = srv({ id: 'primary', name: 'Primary', instances: ['a'] });
const page = (servers: ServerView[], over: Partial<ServersPage> = {}): ServersPage => ({
  servers,
  fresh_auth: null,
  add_kind: 'worker',
  ...over,
});
const node = (over: Partial<ServerView> = {}): ServerView =>
  srv({
    kind: 'cluster-node',
    role: 'server',
    class: 'home',
    site: 'main',
    backup_schedule: null,
    ...over,
  });

describe('servers model', () => {
  it('bytes, schedule and state words', () => {
    // TestServersPanel's values.
    const nas = srv({
      name: 'NAS <b>',
      state: 'enrolling',
      arch: 'arm64',
      cpus: 4,
      mem_bytes: 8e9,
      disk_total: 1e12,
      disk_free: 5e11,
    });
    expect(bytes(999)).toBe('999 B');
    expect(bytes(5e11)).toBe('500.0 GB');
    expect(bytes(1e12)).toBe('1.0 TB');
    expect(bytes(undefined)).toBe('0 B');
    expect(bytes('x')).toBe('0 B');
    expect(freeText(nas)).toEqual(['4 · 8.0 GB', 'disk 500.0 GB of 1.0 TB free']);
    expect(
      freeText(
        srv({
          cpus: 8,
          mem_bytes: 32e9,
          disk_total: 480e9,
          disk_free: 212e9,
          data_total: 3.6e12,
          data_free: 1.4e12,
        }),
      ),
    ).toEqual(['8 · 32.0 GB', 'disk 212.0 GB of 480.0 GB free', 'data 1.4 TB of 3.6 TB free']);
    expect(freeText(srv())).toEqual([]);

    expect(WEEKDAYS[0]).toBe('Sunday');
    expect(WEEKDAYS).toHaveLength(7);
    expect(scheduleText(undefined)).toBe('off');
    expect(scheduleText(null)).toBe('off');
    expect(scheduleText({ mode: 'off', hour: 3, weekday: 0 })).toBe('off');
    expect(scheduleText({ mode: 'daily', hour: 3, weekday: 5 })).toBe('daily at 03:00');
    expect(scheduleText({ mode: 'weekly', hour: 4, weekday: 0 })).toBe('weekly on Sunday at 04:00');
    expect(scheduleText({ mode: 'weekly', hour: 4, weekday: 9 })).toBe('weekly on ? at 04:00');

    expect(STATE_BADGE).toEqual({
      ready: { word: 'ready', tone: 'success' },
      offline: { word: 'offline', tone: 'warn' },
      enrolling: { word: 'enrolling', tone: 'info' },
      removing: { word: 'removing', tone: 'info' },
      revoked: { word: 'revoked', tone: 'secondary' },
    });
    expect(stateBadge('enrolling')).toEqual({
      word: 'enrolling',
      tone: 'info',
    });
    expect(stateBadge('limbo <b>')).toEqual({
      word: 'limbo <b>',
      tone: 'secondary',
    });
    expect(stateBadge('constructor')).toEqual({
      word: 'constructor',
      tone: 'secondary',
    });

    // The primary has no revoke or remove; an enrolling worker stops its
    // enrolment; a revoked one can't be revoked again.
    expect(serverActions(PRIMARY)).toEqual({
      stopEnrol: false,
      revoke: false,
      remove: false,
    });
    expect(serverActions(nas)).toEqual({
      stopEnrol: true,
      revoke: true,
      remove: true,
    });
    expect(serverActions(srv({ state: 'revoked' }))).toEqual({
      stopEnrol: false,
      revoke: false,
      remove: true,
    });

    expect(engineText(srv({ runtime: 'podman', rootless: true, arch: 'amd64' }))).toBe('podman (rootless) · amd64');
    expect(engineText(srv({ runtime: '', arch: '' }))).toBe('—');
    expect(engineText(node({ ingress: true, storage: true }))).toBe('server · home · main · ingress · storage');
    expect(engineText(node({ role: '', class: '', site: '' }))).toBe('— · — · main');

    // Last contact in the Hub's zone; certificate as a date.
    expect(lastContactText(PRIMARY, short, date)).toEqual({
      main: 'this server',
      sub: '',
    });
    expect(lastContactText(srv({ state: 'enrolling' }), short, date)).toEqual({
      main: 'waiting for the join',
      sub: '',
    });
    expect(
      lastContactText(
        srv({
          last_contact: '2026-12-22T11:03:00Z',
          agent_version: '0.9.4',
          cert_not_after: '2027-01-30T08:00:00Z',
        }),
        short,
        date,
      ),
    ).toEqual({
      main: '22 Dec, 12:03',
      sub: 'agent 0.9.4 · cert until 30 Jan 2027',
    });
    expect(lastContactText(srv({ last_contact: '0001-01-01T00:00:00Z' }), short, date)).toEqual({ main: '—', sub: '' });
  });

  it('problem words by code, never by text', () => {
    const since = '2026-12-21T20:00:00Z'; // 17 hours before NOW
    // An offline server whose error reads like a parked revoke still reads offline.
    expect(
      problemWords(
        srv({
          state: 'offline',
          error: 'revoked; waiting for quorum…',
          problem: { code: 'offline', since },
        }),
        short,
        NOW,
      ),
    ).toBe('No contact for 17 hours: the agent may be stopped (systemctl status portcullis-agent).');
    expect(
      problemWords(
        srv({
          error: 'disk full <b>',
          problem: { code: 'agent_error', since },
        }),
        short,
        NOW,
      ),
    ).toBe('The agent reports a problem: disk full <b>');
    expect(problemWords(srv({ state: 'revoked', problem: { code: 'revoking', since } }), short, NOW)).toBe(
      'Revoking: waiting for the node to confirm.',
    );
    const parked = 'revoked; waiting for quorum to remove its etcd member';
    expect(problemWords(srv({ error: parked, problem: { code: 'revoke_parked', since } }), short, NOW)).toBe(parked);
    expect(
      problemWords(
        srv({
          error: 'its join was voided',
          problem: { code: 'join_voided', since },
        }),
        short,
        NOW,
      ),
    ).toBe('its join was voided');
    // An unknown code: "Problem since <time>." plus the error.
    expect(
      problemWords(
        srv({
          error: 'something new',
          problem: { code: 'brand_new' as never, since },
        }),
        short,
        NOW,
      ),
    ).toBe('Problem since 21 Dec, 21:00. something new');
    // No problem: no line, whatever the error says.
    expect(problemWords(srv({ error: 'No contact for ages' }), short, NOW)).toBe('');
  });

  it('a zero or unreadable since is unknown: never a date (ruling R9)', () => {
    for (const since of ['0001-01-01T00:00:00Z', 'not a time', '']) {
      expect(problemWords(srv({ state: 'offline', problem: { code: 'offline', since } }), short, NOW)).toBe(
        'No contact: the agent may be stopped (systemctl status portcullis-agent).',
      );
      const unknown = problemWords(srv({ error: 'boom', problem: { code: 'nope' as never, since } }), short, NOW);
      expect(unknown).toBe('Problem. boom');
      expect(unknown).not.toMatch(/\d|—/);
    }
    expect(
      problemWords(
        srv({
          problem: { code: 'nope' as never, since: '0001-01-01T00:00:00Z' },
        }),
        short,
        NOW,
      ),
    ).toBe('Problem.');
  });

  it('add body for a worker and a node', () => {
    // The addBody half of TestClusterNodeAddDialog.
    const form = {
      id: ' n4 ',
      name: '',
      role: 'server',
      class: '',
      site: '',
      ingress: '',
      storage: 'false',
      public_endpoint: ' 203.0.113.7:40000 ',
    };
    expect(addBody(form, 'cluster-node')).toEqual({
      id: 'n4',
      name: '',
      kind: 'cluster-node',
      role: 'server',
      public_endpoint: '203.0.113.7:40000',
      storage: false,
    });
    // The brief's example: role and class left out, a site, storage no.
    expect(
      addBody(
        {
          id: 'n4',
          name: 'Attic NUC',
          role: '',
          class: '',
          site: 'fsn',
          ingress: '',
          storage: 'false',
          public_endpoint: '',
        },
        'cluster-node',
      ),
    ).toEqual({
      id: 'n4',
      name: 'Attic NUC',
      kind: 'cluster-node',
      site: 'fsn',
      storage: false,
    });
    expect(addBody({ id: 'n5', name: 'x', ingress: 'true', storage: 'true' }, 'cluster-node')).toEqual({
      id: 'n5',
      name: 'x',
      kind: 'cluster-node',
      ingress: true,
      storage: true,
    });
    // A worker: id and name only, whatever else the form holds.
    expect(
      addBody(
        {
          id: ' nas ',
          name: ' Attic NAS ',
          role: 'server',
          site: 'fsn',
          storage: 'true',
        },
        'worker',
      ),
    ).toEqual({
      id: 'nas',
      name: 'Attic NAS',
    });
  });

  it('settings body: weekday only for weekly, default networks null, primary schedule only, node name only', () => {
    const draft = {
      name: 'Garage NAS',
      nets: ' 192.168.20.0/24 \n\n fd00:20::/64\n',
      netsDefault: false,
      mode: 'weekly' as const,
      hour: '4',
      weekday: '0',
    };
    expect(readSettings(draft, false, false)).toEqual({
      backup_schedule: { mode: 'weekly', hour: 4, weekday: 0 },
      name: 'Garage NAS',
      local_networks: ['192.168.20.0/24', 'fd00:20::/64'],
    });
    // Daily sends weekday 0 whatever the picker shows (the old readDetail).
    expect(readSettings({ ...draft, mode: 'daily', hour: 3, weekday: 5 }, false, false).backup_schedule).toEqual({
      mode: 'daily',
      hour: 3,
      weekday: 0,
    });
    expect(readSettings({ ...draft, mode: 'weekly', weekday: 6 }, false, false).backup_schedule).toEqual({
      mode: 'weekly',
      hour: 4,
      weekday: 6,
    });
    // The default list ticked: null, whatever the box holds.
    expect(readSettings({ ...draft, netsDefault: true }, false, false).local_networks).toBeNull();
    // The primary: the schedule only.
    expect(readSettings(draft, true, false)).toEqual({
      backup_schedule: { mode: 'weekly', hour: 4, weekday: 0 },
    });
    // A cluster node: its name only.
    expect(readSettings(draft, false, true)).toEqual({ name: 'Garage NAS' });
  });

  it('cluster mode, sites, the notice', () => {
    expect(clusterMode(page([PRIMARY], { add_kind: 'cluster-node' }))).toBe(true);
    expect(clusterMode(page([PRIMARY]))).toBe(false);
    expect(clusterMode(undefined)).toBe(false);
    expect(
      siteNames(
        page([
          PRIMARY,
          node({ id: 'n3', site: 'fsn' }),
          node({ id: 'n2', site: 'main' }),
          node({ id: 'n5', site: 'ber' }),
          srv({ site: 'zzz' }),
        ]),
      ),
    ).toEqual(['main', 'ber', 'fsn']);
    expect(siteNames(undefined)).toEqual(['main']);
    expect(SERVER_NOTICE).toBe('Joining as a server gives this machine full control of the cluster (cluster-admin).');
  });

  it('revoke and remove texts, verbatim; remove refused with instances', () => {
    const w = srv({ name: 'Attic Pi', id: 'attic-pi', instances: ['a', 'b'] });
    const docker = page([PRIMARY, w]);
    const kube = page([PRIMARY, node({ id: 'n3', name: 'Hetzner' })], {
      add_kind: 'cluster-node',
    });
    expect(revokeText(docker, w)).toBe(
      "Revoke server Attic Pi? It can't reach the Hub any more, its certificate is revoked and its instances are orphaned: restore each from a backup (it lands on this server; move it afterwards) or Forget it.",
    );
    expect(removeText(docker, w)).toBe('Remove server Attic Pi? Only a server without instances can be removed.');
    expect(revokeText(kube, kube.servers[1]!)).toBe(
      "Revoke node Hetzner now (lost or stolen)? It is deleted from the cluster at once, its certificate and mesh peer revoked and the cluster's tokens rotated; nothing on the machine is cleaned up.",
    );
    expect(removeText(kube, kube.servers[1]!)).toBe(
      'Remove node Hetzner? It is cordoned and drained (disruption budgets respected; refused if a quorum would drop below its minimum), removed from the cluster, and k3s is uninstalled on it.',
    );
    expect(revokeText(docker, w)).not.toContain('Type its id');
    expect(removeRefused(w)).toBe(true);
    expect(removeRefused(srv({ instances: [] }))).toBe(false);
    expect(removeRefused(node({ instances: ['x'] }))).toBe(false);
    expect(REMOVE_REFUSED).toBe('Only a server without instances can be removed. Move or delete its instances first.');
  });

  it('the header line', () => {
    const weekly = { mode: 'weekly' as const, hour: 4, weekday: 0 };
    expect(
      serversStatus(
        page([
          srv({
            id: 'primary',
            backup_schedule: { mode: 'daily', hour: 3, weekday: 0 },
          }),
          srv({ id: 'a', backup_schedule: weekly }),
          srv({ id: 'b', state: 'offline' }),
          srv({ id: 'c', backup_schedule: weekly }),
        ]),
      ),
    ).toBe('The primary and 3 workers · 1 offline · scheduled backups on 3 of 4');
    expect(serversStatus(page([srv({ id: 'primary' }), srv({ id: 'a' })]))).toBe('The primary and 1 worker · scheduled backups off');
    expect(serversStatus(page([srv({ id: 'primary' })]))).toBe('Only this server · scheduled backups off');
    expect(serversStatus(page([srv({ id: 'primary', backup_schedule: weekly })]))).toBe('Only this server · scheduled backups on');
    const kube = page([PRIMARY, node({ id: 'n1' }), node({ id: 'n2' }), node({ id: 'n3', site: 'fsn' }), node({ id: 'n4', site: '' })], {
      add_kind: 'cluster-node',
    });
    expect(serversStatus(kube)).toBe('4 cluster nodes on 2 sites');
    expect(serversStatus(kube, true)).toBe('4 cluster nodes on 2 sites · HA is on');
    expect(serversStatus(page([PRIMARY, node({ id: 'n1' })], { add_kind: 'cluster-node' }), false)).toBe('1 cluster node · HA is off');
  });

  it('enrolment steps: marks, states and the end line', () => {
    const rec = (over: Partial<OpRecord>): OpRecord => ({
      op: 'server_enrol',
      at: '2026-12-22T12:00:00Z',
      ok: false,
      ...over,
    });
    const steps: OpRecord['steps'] = [
      { key: 'code', label: 'Code issued', state: 'done' },
      {
        key: 'join',
        label: 'Waiting for the machine to join',
        state: 'running',
        detail: '<b>x</b>',
      },
      { key: 'k3s', label: 'k3s agent ready', state: 'waiting' },
      { key: 'mesh', label: 'Mesh peer up', state: 'failed' },
      { key: 's', label: 'Stopped', state: 'stopped' },
      { key: 'u', label: 'Undone', state: 'undone' },
    ];
    const out = stepsRows(rec({ running: true, steps }));
    expect(out.rows.map((r) => r.mark)).toEqual(['✓', '…', '·', '✗', '–', '–']);
    expect(out.rows[1]).toEqual({
      key: 'join',
      state: 'running',
      label: 'Waiting for the machine to join',
      detail: '<b>x</b>',
      mark: '…',
    });
    expect(out.end).toBeNull();
    expect(stepsRows(rec({ running: false, ok: true, steps })).end).toEqual({
      ok: true,
      text: 'done',
    });
    expect(stepsRows(rec({ running: false, ok: false, error: 'the code expired', steps })).end).toEqual({
      ok: false,
      text: 'the code expired',
    });
    expect(stepsRows(rec({ running: false, ok: false, steps })).end).toEqual({
      ok: false,
      text: 'stopped',
    });
    expect(stepsRows(null)).toEqual({ rows: [], end: null });
    expect(stepsRows(rec({}))).toEqual({ rows: [], end: null });
  });
});
