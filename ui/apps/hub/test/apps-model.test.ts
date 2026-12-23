import { describe, it, expect } from 'vitest';
import type { InstanceView, OpSummary } from '@portcullis/api';
import {
  appName,
  instName,
  initials,
  JOB_WORDS,
  instStatus,
  namesLine,
  groupRows,
  headerLine,
} from '../lib/apps/model';
import {
  appsInstances,
  appsCatalog,
  appsUsers,
  appsDirectory,
  appsOps,
  jellyfinEnableRecord,
  fixtureInstance,
} from './fixtures/apps';

const base = fixtureInstance('immich');
const withState = (o: Partial<InstanceView>): InstanceView => ({ ...base, bypass: [], ...o });

describe('appName / instName', () => {
  it('names the app from the catalog, else by its template id', () => {
    expect(appName('nextcloud', appsCatalog)).toBe('Nextcloud');
    expect(appName('ghost', appsCatalog)).toBe('ghost');
    expect(appName('nextcloud')).toBe('nextcloud');
  });

  it('is the name, else "<App> · <label or id>"', () => {
    expect(instName(withState({ name: 'Nextcloud · Family' }), appsCatalog)).toBe('Nextcloud · Family');
    expect(instName(withState({ name: '', label: 'Home', template: 'nextcloud' }), appsCatalog)).toBe('Nextcloud · Home');
    expect(instName(withState({ name: '', label: '', id: 'nc2', template: 'nextcloud' }), appsCatalog)).toBe('Nextcloud · nc2');
  });

  // TestHubInstLineEscapes: the model returns the text itself, never HTML.
  it('escapes nothing by hand', () => {
    const evil = '<img src=x onerror=1>';
    expect(instName(withState({ name: '', label: evil, template: 'nextcloud' }), appsCatalog)).toBe('Nextcloud · ' + evil);
    expect(instName(withState({ name: evil }))).toBe(evil);
    expect(instStatus(withState({ state: 'error', error: evil })).text).toBe("can't run: " + evil);
  });
});

describe('initials', () => {
  it('is the first letter, as drawn', () => {
    expect(initials('Gitea')).toBe('G');
    expect(initials('paperless-ngx')).toBe('P');
  });

  it('adds a letter when an earlier app took the first one', () => {
    expect(initials('Stalwart', new Set(['S']))).toBe('St');
    // The second capital, lowercase, comes before the next letter.
    expect(initials('Matrix Synapse', new Set(['M']))).toBe('Ms');
    expect(initials('Gitea', new Set(['G']))).toBe('Gi');
    expect(initials('NetBird', new Set(['N']))).toBe('Nb');
  });

  it('skips a second letter whose pair is taken too', () => {
    expect(initials('Gitea', new Set(['G', 'Gi']))).toBe('Gt');
    expect(initials('NetBird', new Set(['N', 'Nb']))).toBe('Ne');
    expect(initials('Stalwart', new Set(['S', 'St']))).toBe('Sa');
  });
});

// TestHubStatusSummary, TestHubInstStatus
describe('statusSummary words', () => {
  const on = (running: number, total: number, job: '' | 'done' | 'failed' | 'missing' | 'running' | 'pending') =>
    instStatus(withState({ state: 'enabled', status: { running, total, job } }));

  it('keeps the job table verbatim', () => {
    expect(JOB_WORDS).toEqual({
      done: 'setup job done',
      failed: 'setup job failed',
      missing: 'setup job never ran',
      running: 'setup job running',
      pending: 'setup job pending',
    });
  });

  it('words the running containers', () => {
    expect(on(5, 5, 'done')).toEqual({ text: 'running · 5 of 5 · setup job done', tone: 'success', dot: 'running' });
    expect(on(4, 5, '')).toEqual({ text: 'running · 4 of 5', tone: 'warn', dot: 'partial' });
    expect(on(0, 2, '')).toEqual({ text: 'not running · 0 of 2', tone: 'danger', dot: 'stopped' });
    expect(on(2, 2, 'failed')).toEqual({ text: 'running · 2 of 2 · setup job failed', tone: 'danger', dot: 'stopped' });
    expect(on(2, 2, 'missing').tone).toBe('danger');
    expect(on(0, 0, '')).toEqual({ text: 'not running · no containers', tone: 'danger', dot: 'stopped' });
  });

  it('words the other states', () => {
    expect(instStatus(withState({ state: 'created' }))).toEqual({ text: 'not started yet', tone: 'info', dot: 'none' });
    expect(instStatus(withState({ state: 'disabled' }))).toEqual({ text: 'stopped', tone: 'muted', dot: 'none' });
    expect(instStatus(withState({ state: 'deleting' }))).toEqual({ text: 'delete not finished', tone: 'warn', dot: 'partial' });
    expect(instStatus(withState({ state: 'restoring' }))).toEqual({ text: 'restore not finished', tone: 'warn', dot: 'partial' });
    expect(instStatus(withState({ state: 'moving' }))).toEqual({ text: 'moving', tone: 'muted', dot: 'none' });
  });

  it("says why an error state can't run", () => {
    const err = "the template's compose file refers to a missing image";
    expect(instStatus(withState({ state: 'error', error: err }))).toEqual({
      text: "can't run: " + err,
      tone: 'danger',
      dot: 'stopped',
    });
  });

  it('names a failed last op', () => {
    const ha = fixtureInstance('homeassistant');
    expect(instStatus(ha, appsOps.homeassistant)).toEqual({ text: 'last enable failed', tone: 'danger', dot: 'stopped' });
    expect(instStatus(ha).text).toBe('last operation failed');
  });

  it('shows a running op and its step', () => {
    const jf = fixtureInstance('jellyfin');
    expect(instStatus(jf, appsOps.jellyfin, jellyfinEnableRecord)).toEqual({
      text: 'Enabling · step 2 of 4',
      tone: 'accent',
      dot: 'busy',
    });
    // Before its record is read: the op's words alone.
    expect(instStatus(jf, appsOps.jellyfin).text).toBe('Enabling…');
    // An ended record is not a running op.
    expect(instStatus(jf, undefined, { ...jellyfinEnableRecord, running: false }).text).toBe('running · 1 of 4');
  });

  it('says an unreadable status is unknown (Review Focus 2)', () => {
    const ghost = fixtureInstance('ghost');
    expect(instStatus(ghost)).toEqual({
      text: "status unknown: server worker-1 can't be reached: dial tcp 10.0.0.2:2376: i/o timeout",
      tone: 'muted',
      dot: 'none',
    });
    expect(instStatus(withState({ state: 'enabled', status: null }))).toEqual({
      text: 'enabled · checking…',
      tone: 'info',
      dot: 'none',
    });
  });
});

// TestHubNamesLine
describe('namesLine', () => {
  it('lists display first names, sorted, up to max', () => {
    const members = appsDirectory.groups.find((g) => g.name === 'users_gitea')!.members;
    expect(members).toHaveLength(6);
    expect(namesLine(members, appsUsers, 4)).toBe('Anna, Lea, Marco, Tom, … +2');
    expect(namesLine(members, appsUsers, 6)).toBe('Anna, Lea, Marco, Tom, Ugo, zoe');
    expect(namesLine(['someone'], [], 4)).toBe('someone');
  });

  it('the old cases: padded display names, an empty display name, no members', () => {
    const users = [
      { username: 'alice', display_name: 'Alice Smith' },
      { username: 'bob', display_name: '  Bob  ' },
      { username: 'carol', display_name: '' },
      { username: 'dave', display_name: 'Dave' },
    ] as unknown as typeof appsUsers;
    expect(namesLine(['bob', 'alice', 'carol'], users, 5)).toBe('Alice, Bob, carol');
    expect(namesLine(['dave', 'carol', 'bob', 'alice', 'erin', 'frank', 'gus'], users, 3)).toBe('Alice, Bob, carol, … +4');
    expect(namesLine([], users, 3)).toBe('');
  });
});

describe('groupRows', () => {
  const groups = groupRows(appsInstances, appsCatalog);

  it('groups the instances by app, sorted by name', () => {
    expect(groups.map((g) => g.name)).toEqual([
      'ghost',
      'Gitea',
      'Home Assistant',
      'Immich',
      'Jellyfin',
      'Nextcloud',
      'Paperless-ngx',
      'Samba',
      'Stalwart',
      'Vaultwarden',
    ]);
    // The catalog's apps keep the drawn letters (Gitea "G"); ghost, which
    // left the catalog, takes the extra letter.
    expect(groups.map((g) => g.initials)).toEqual(['Gh', 'G', 'H', 'I', 'J', 'N', 'P', 'S', 'St', 'V']);
  });

  it('sorts a group by instance name and takes multi from the catalog', () => {
    const nc = groups.find((g) => g.template === 'nextcloud')!;
    expect(nc.multi).toBe(true);
    expect(nc.instances.map((i) => i.id)).toEqual(['nextcloud-family', 'nextcloud']);
    expect(groups.find((g) => g.template === 'gitea')!.multi).toBe(false);
  });

  it('keeps an unknown template in its own group (Review Focus 1)', () => {
    const ghost = groups.find((g) => g.template === 'ghost')!;
    expect(ghost).toEqual({ template: 'ghost', name: 'ghost', initials: 'Gh', multi: false, instances: [fixtureInstance('ghost')] });
  });
});

describe('headerLine', () => {
  const known = appsInstances.filter((i) => i.id !== 'ghost');
  const extra: InstanceView = { ...fixtureInstance('jellyfin'), id: 'jellyfin-kids', name: 'Jellyfin · Kids', state: 'disabled', status: null };
  const eleven = [...known, extra];
  const attention = new Set(['gitea', 'homeassistant']);

  it('counts instances, apps, running, attention and ops', () => {
    expect(headerLine(eleven, attention, 1, false)).toBe(
      '11 instances of 9 apps · 6 running · 2 need attention · 1 operation running'
    );
    expect(headerLine(eleven, attention, 1, true)).toBe('11 instances · 6 running · 2 need attention');
  });

  it('says how many a filtered list shows', () => {
    expect(headerLine(eleven, attention, 1, false, 2)).toBe('Showing 2 of 11 instances');
  });

  it('leaves the empty parts out', () => {
    const one = [fixtureInstance('gitea')];
    expect(headerLine(one, new Set(), 0, false)).toBe('1 instance of 1 app');
    expect(headerLine(one, new Set(['gitea']), 2, false)).toBe('1 instance of 1 app · 1 needs attention · 2 operations running');
    expect(headerLine([], new Set(), 0, false)).toBe('No apps installed');
  });

  it('counts the fixture with ghost', () => {
    const ops: Record<string, OpSummary> = appsOps;
    const running = Object.values(ops).filter((o) => o.running).length;
    expect(headerLine(appsInstances, attention, running, false)).toBe(
      '11 instances of 10 apps · 6 running · 2 need attention · 1 operation running'
    );
  });
});
