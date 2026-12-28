import { describe, it, expect } from 'vitest';
import type { DoctorFinding, DoctorReport, OpRecord } from '@portcullis/api';
import {
  SEVERITIES,
  SEV_TITLE,
  chips,
  doctorFindingHref,
  factsParts,
  fixProgress,
  groups,
  lastScan,
  linkOf,
  muted,
  opNote,
  opsRunningLine,
  scanLine,
  scanProgress,
} from '../lib/doctor/model';

function finding(over: Partial<DoctorFinding>): DoctorFinding {
  return { fp: 'x', kind: 'k', severity: 'warning', title: 't', why: 'w', token: 'tok', ...over };
}

const MUTE = { reason: 'known', actor: 'admin@example.org', at: '2026-12-22T03:00:00Z' };

const REPORT: DoctorReport = {
  findings: [
    finding({ fp: 'p1', severity: 'problem' }),
    finding({ fp: 'w1', severity: 'warning' }),
    finding({ fp: 'w2', severity: 'warning' }),
    finding({ fp: 'w3', severity: 'warning' }),
    finding({ fp: 'i1', severity: 'info' }),
    finding({ fp: 'i2', severity: 'info' }),
    finding({ fp: 'm1', severity: 'warning', muted: MUTE }),
  ],
  counts: { problem: 1, warning: 3, info: 2 },
  muted: 1,
  scans: [
    { target: '/srv/a', at: '2026-12-21T04:00:00Z', partial: false, entries: 3 },
    { target: '/srv/b', at: '2026-12-22T04:00:00Z', partial: false, entries: 3 },
    { target: '/srv/c', at: '2026-12-20T04:00:00Z', partial: false, entries: 3 },
  ],
};

const fps = (fs: DoctorFinding[]) => fs.map((f) => f.fp);

describe('doctor model', () => {
  it('groups, chips and the muted fold', () => {
    expect(SEVERITIES).toEqual(['problem', 'warning', 'info']);
    expect(SEV_TITLE).toEqual({ problem: 'Problems', warning: 'Warnings', info: 'Notes' });

    const all = groups(REPORT, 'all');
    expect(all.map((g) => [g.sev, g.title, fps(g.findings)])).toEqual([
      ['problem', 'Problems', ['p1']],
      ['warning', 'Warnings', ['w1', 'w2', 'w3']],
      ['info', 'Notes', ['i1', 'i2']],
    ]);
    expect(groups(REPORT, 'warning').map((g) => [g.sev, fps(g.findings)])).toEqual([['warning', ['w1', 'w2', 'w3']]]);
    expect(groups(REPORT, 'muted')).toEqual([]);
    // An empty group is left out.
    expect(groups({ ...REPORT, findings: [finding({ fp: 'only', severity: 'info' })] }, 'all').map((g) => g.sev)).toEqual([
      'info',
    ]);
    expect(groups({ ...REPORT, findings: [] }, 'problem')).toEqual([]);

    expect(fps(muted(REPORT))).toEqual(['m1']);
    expect(muted({ ...REPORT, findings: [] })).toEqual([]);

    expect(chips(REPORT)).toEqual([
      { key: 'all', label: 'All', count: 6 },
      { key: 'problem', label: '1 problem', count: 1 },
      { key: 'warning', label: '3 warnings', count: 3 },
      { key: 'info', label: '2 notes', count: 2 },
      { key: 'muted', label: '1 muted', count: 1 },
    ]);
    // Zero counts keep their severity chip; no muted chip without muted findings.
    expect(chips({ ...REPORT, counts: { warning: 1 }, muted: 0 })).toEqual([
      { key: 'all', label: 'All', count: 1 },
      { key: 'problem', label: '0 problems', count: 0 },
      { key: 'warning', label: '1 warning', count: 1 },
      { key: 'info', label: '0 notes', count: 0 },
    ]);
  });

  it('facts, the last scan and finding hrefs', () => {
    const f = finding({ instances: ['immich', 'nextcloud-family'], folders: ['photos', 'gone'], paths: ['/srv/photos'] });
    expect(factsParts(f, { photos: 'Family photos' })).toEqual([
      { kind: 'apps', items: ['immich', 'nextcloud-family'] },
      { kind: 'folders', items: ['Family photos', 'gone'] },
      { kind: 'paths', items: ['/srv/photos'] },
    ]);
    expect(factsParts(finding({ instances: [], paths: ['/x'] }), {})).toEqual([{ kind: 'paths', items: ['/x'] }]);
    expect(factsParts(finding({}), {})).toEqual([]);

    expect(lastScan(REPORT)).toBe('2026-12-22T04:00:00Z');
    expect(lastScan({ ...REPORT, scans: [] })).toBeUndefined();

    expect(doctorFindingHref('ab12')).toBe('/doctor/?fp=ab12');
    expect(doctorFindingHref('ab12', 'rebind_port')).toBe('/doctor/?fp=ab12&fix=rebind_port');
    expect(doctorFindingHref('a b&c', 'x=y')).toBe('/doctor/?fp=a%20b%26c&fix=x%3Dy');
  });

  it('scan and fix lines from structured records', () => {
    const base: OpRecord = { op: 'doctor_scan', at: '2026-12-22T10:00:00Z', ok: true };
    const done: OpRecord = {
      ...base,
      scan: { targets: 12, scanned: 11, failed: 0, skipped: 1, skipped_paths: [{ path: '/mnt/usb', why: "isn't mounted" }] },
    };
    expect(scanLine(done)).toBe("Disk checks done: 11 of 12 scanned, 1 skipped (/mnt/usb isn't mounted).");
    expect(
      scanLine({
        ...base,
        scan: {
          targets: 12,
          scanned: 9,
          failed: 1,
          skipped: 2,
          skipped_paths: [
            { path: '/mnt/usb', why: "isn't mounted" },
            { path: '/mnt/nas', why: 'is busy' },
          ],
        },
      })
    ).toBe("Disk checks done: 9 of 12 scanned, 1 failed, 2 skipped (/mnt/usb isn't mounted; /mnt/nas is busy).");
    expect(scanLine({ ...base, scan: { targets: 3, scanned: 3, failed: 0, skipped: 0, skipped_paths: [] } })).toBe(
      'Disk checks done: 3 of 3 scanned.'
    );
    expect(scanLine({ ...base, scan: { targets: 2, scanned: 1, failed: 0, skipped: 1, skipped_paths: [] } })).toBe(
      'Disk checks done: 1 of 2 scanned, 1 skipped.'
    );
    expect(scanLine(base)).toBe('Disk checks done: 0 of 0 scanned.');

    const now = Date.parse('2026-12-22T10:00:14Z');
    const step = (i: number, state: 'waiting' | 'running' | 'done' | 'failed') => ({
      key: `target:${i}`,
      label: `/srv/t${i}`,
      state,
    });
    const scanning: OpRecord = {
      ...base,
      ok: false,
      running: true,
      steps: [
        ...[0, 1, 2, 3].map((i) => step(i, 'done')),
        step(4, 'failed'),
        step(5, 'running'),
        ...[6, 7, 8, 9, 10, 11].map((i) => step(i, 'waiting')),
      ],
    };
    expect(scanProgress(scanning, now)).toBe('Scanning the shared folders and shared paths… 14 s · 5 of 12 done');
    expect(scanProgress({ ...scanning, steps: [] }, new Date(now))).toBe(
      'Scanning the shared folders and shared paths… 14 s'
    );
    // A clock behind the record's start never reads negative.
    expect(scanProgress({ ...scanning, steps: [] }, Date.parse('2026-12-22T09:59:58Z'))).toBe(
      'Scanning the shared folders and shared paths… 0 s'
    );

    const fixing: OpRecord = {
      op: 'doctor_fix',
      at: '2026-12-22T10:00:05Z',
      ok: false,
      running: true,
      steps: [
        { key: 'override', label: 'writing the override', state: 'done' },
        { key: 'restart', label: 'restarting immich', state: 'running' },
        { key: 'audit', label: 'recording it', state: 'waiting' },
      ],
    };
    expect(fixProgress(fixing, now)).toBe('Applying… 9 s · step 2 of 3: restarting immich');
    // Between steps: the next waiting one.
    expect(
      fixProgress({ ...fixing, steps: fixing.steps!.map((s) => (s.key === 'restart' ? { ...s, state: 'done' as const } : s)) }, now)
    ).toBe('Applying… 9 s · step 3 of 3: recording it');
    expect(fixProgress({ ...fixing, steps: undefined }, now)).toBe('Applying… 9 s');
  });

  it('links only for known routes', () => {
    const open = (route: string, params?: Record<string, string>) =>
      finding({ link: { instance: 'immich', option: '', open: { route, params, label: 'Open Settings tab' } } });

    expect(linkOf(open('/apps/instance/', { id: 'immich', tab: 'settings' }))).toEqual({
      href: '/apps/instance/?id=immich&tab=settings',
      label: 'Open Settings tab',
    });
    expect(linkOf(open('/backups/'))).toEqual({ href: '/backups/', label: 'Open Settings tab' });
    expect(linkOf(open('/settings/', { section: 'a b&c' }))).toEqual({
      href: '/settings/?section=a+b%26c',
      label: 'Open Settings tab',
    });
    expect(linkOf(open('/nope/'))).toBeNull();
    expect(linkOf(open('javascript:alert(1)'))).toBeNull();
    expect(linkOf(open('https://evil.example/backups/'))).toBeNull();
    // The Hub always sends open (it drops a link without one); a malformed answer still gives no link.
    expect(linkOf(finding({ link: { instance: 'immich', option: '' } as DoctorFinding['link'] }))).toBeNull();
    expect(linkOf(finding({}))).toBeNull();
  });

  it('op notes name the op and its target, and link to it', () => {
    const op = (o: Partial<NonNullable<DoctorFinding['op_in_progress']>>) => ({
      id: 'op-1',
      kind: 'update',
      key: 'nextcloud',
      instance: 'nextcloud',
      target: 'Nextcloud',
      ...o,
    });
    expect(opNote(op({}))).toEqual({
      text: 'An update is in progress for Nextcloud; this may clear when it finishes.',
      action: { kind: 'progress', key: 'nextcloud', opId: 'op-1' },
    });
    expect(opNote(op({ kind: 'backup' }))?.text).toBe(
      'A backup is in progress for Nextcloud; this may clear when it finishes.'
    );
    expect(opNote(op({ kind: 'restore' }))?.text).toMatch(/^A restore is in progress for Nextcloud;/);
    expect(opNote(op({ kind: 'create' }))?.text).toMatch(/^An install is in progress for Nextcloud;/);
    // Review #151 item 3: turning on and off, and the other instance ops, in words.
    expect(opNote(op({ kind: 'enable' }))?.text).toBe(
      'Turning on Nextcloud is in progress; this may clear when it finishes.'
    );
    expect(opNote(op({ kind: 'disable' }))?.text).toMatch(/^Turning off Nextcloud is in progress;/);
    expect(opNote(op({ kind: 'hook' }))?.text).toMatch(/^A settings hook is in progress for Nextcloud;/);
    expect(opNote(op({ kind: 'reload' }))?.text).toMatch(/^A settings reload is in progress for Nextcloud;/);
    expect(opNote(op({ kind: 'credentials' }))?.text).toMatch(/^Revoking AI credentials of Nextcloud is in progress;/);
    expect(opNote(op({ kind: 'mail_restart' }))?.text).toMatch(/^A mail server restart is in progress for Nextcloud;/);
    expect(opNote(op({ kind: 'revoke_leaver' }))?.text).toMatch(
      /^Removing a leaver's file-sharing access to Nextcloud is in progress;/
    );
    expect(opNote(op({ kind: 'person_tree_owner' }))?.text).toMatch(
      /^Fixing the owner of a personal folder of Nextcloud is in progress;/
    );
    // Item 6: further matched operations are counted.
    expect(opNote(op({ others: 1 }))?.text).toBe(
      'An update is in progress for Nextcloud (and 1 more operation); this may clear when they finish.'
    );
    expect(opNote(op({ others: 2 }))?.text).toMatch(/\(and 2 more operations\); this may clear when they finish\.$/);
    // Item 4: a finding from the disk scans asks for a new scan.
    // Re-review item 2: it doesn't clear by itself, so no "this may clear".
    expect(opNote(op({ rescan: true }))?.text).toBe(
      'An update is in progress for Nextcloud. Run the disk checks again after it finishes.'
    );
    expect(opNote(op({ rescan: true, others: 1 }))?.text).toBe(
      'An update is in progress for Nextcloud (and 1 more operation). Run the disk checks again after they finish.'
    );
    expect(opNote(op({ kind: 'db_upgrade' }))?.text).toMatch(/^A database upgrade is in progress for Nextcloud;/);
    // An unknown kind still names itself.
    expect(opNote(op({ kind: 'mail_void_retry' }))?.text).toMatch(/^A mail void retry operation is in progress for Nextcloud;/);
    // No target words: the key.
    expect(opNote(op({ target: '' }))?.text).toMatch(/in progress for nextcloud;/);
    // A non-instance op: its route when the Hub UI has it, else no link.
    const folder = op({
      kind: 'folder_assign',
      key: '_folder.media',
      instance: undefined,
      target: 'shared folder Family media',
      open: { route: '/settings/', params: { section: 'storage' }, label: 'Open' },
    });
    expect(opNote(folder)).toEqual({
      text: 'A shared folder change is in progress for shared folder Family media; this may clear when it finishes.',
      action: { kind: 'open', href: '/settings/?section=storage' },
    });
    expect(opNote({ ...folder, open: { route: '/nope/', label: 'Open' } })?.action).toBeNull();
    expect(opNote(undefined)).toBeNull();
  });

  it('the running operations line', () => {
    expect(opsRunningLine(undefined)).toBeNull();
    expect(opsRunningLine(0)).toBeNull();
    expect(opsRunningLine(1)).toBe('1 operation running');
    expect(opsRunningLine(3)).toBe('3 operations running');
  });
});
