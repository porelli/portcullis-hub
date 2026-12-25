/**
 * Plan 7c Task 2: the Storage model (web/folders.js's slug, md(),
 * opResultHtml, openAssign's merge, the hints) as pure helpers.
 */
import { describe, it, expect } from 'vitest';
import type { FolderView, OpRecord } from '@portcullis/api';
import { shortHubDateTime } from '../lib/time/hub-time';
import {
  CHANGE_TONES,
  CHANGE_WORDS,
  CREATE_ASK,
  GID_HINT,
  ID_HINT,
  ID_RE,
  NO_USES_TEXT,
  cleanSub,
  lastCheck,
  mergeUses,
  opResult,
  planText,
  serverName,
  slug,
  folderUseWords,
} from '../lib/hub-settings/storage/model';

const NOW = Date.parse('2026-12-24T12:00:00Z');
const short = (iso: string) => shortHubDateTime(iso, 'UTC', NOW);

const folder = (over: Partial<FolderView> = {}): FolderView => ({
  id: 'family-photos',
  name: 'Family photos',
  path: '/srv/photos',
  server: '',
  description: '',
  gid: 60001,
  adopted: false,
  uses: [],
  ...over,
});

const rec = (over: Partial<OpRecord> = {}): OpRecord => ({ op: 'folder_assign', at: '2026-12-22T12:04:00Z', ok: true, ...over });

describe('storage model', () => {
  it('slug and id rule', () => {
    expect(slug('Family Photos!')).toBe('family-photos');
    expect(slug('2019 scans')).toBe('scans');
    const forty = 'abcdefghij'.repeat(4);
    expect(slug(forty)).toBe(forty.slice(0, 31));
    expect(slug(forty)).toHaveLength(31);
    expect(slug('a'.repeat(30) + ' b')).toBe('a'.repeat(30)); // no trailing dash after the cut
    expect(slug('')).toBe('');
    expect(ID_RE.test('family-photos')).toBe(true);
    expect(ID_RE.test(slug(forty))).toBe(true);
    expect(ID_RE.test('a'.repeat(32))).toBe(false);
    expect(ID_RE.test('9lives')).toBe(false);
    expect(ID_RE.test('Photos')).toBe(false);
  });

  it('the hints in the old words', () => {
    expect(ID_HINT).toBe('Lowercase letters, digits and dashes; it never changes.');
    expect(GID_HINT).toBe(
      'At least 1000, not 65534, outside 60000–60999. Anything mounted with that gid becomes reachable by this folder’s apps.'
    );
    expect(NO_USES_TEXT).toBe(
      "No app uses this folder yet. To use it, open an app's Settings and choose this folder in one of its folder settings."
    );
    expect(CREATE_ASK('/srv/recipes')).toEqual([
      'Create ',
      { code: '/srv/recipes' },
      ' on the host (an empty directory, nothing else changes)?',
    ]);
  });

  it('use words, server names and subfolders', () => {
    expect(
      folderUseWords({ instance: 'nextcloud-family', key: 'ext', label: 'External storage', subpath: 'phones', access: 'write', declared: true, read_only: false })
    ).toEqual({ instance: 'nextcloud-family', setting: 'External storage', subpath: 'phones', access: 'read/write' });
    expect(folderUseWords({ instance: 'immich', key: 'library', label: '', subpath: '', access: 'read', declared: true, read_only: true })).toEqual({
      instance: 'immich',
      setting: 'library',
      access: 'read-only',
    });
    const servers = [
      { id: 'primary', name: 'hub' },
      { id: 'w1', name: 'nas-garage' },
      { id: 'w2', name: '' },
    ];
    expect(serverName(folder(), servers)).toBe('primary');
    expect(serverName(folder({ server: 'w1' }), servers)).toBe('nas-garage');
    expect(serverName(folder({ server: 'w2' }), servers)).toBe('w2');
    expect(serverName(folder({ server: 'gone' }), [])).toBe('gone');
    expect(cleanSub('  /incoming/2024/ ')).toBe('incoming/2024');
    expect(cleanSub('//')).toBe('');
    expect(CHANGE_WORDS).toEqual({ add: 'added', remove: 'removed', keep: 'kept' });
    expect(CHANGE_TONES).toEqual({ add: 'success', remove: 'danger', keep: 'neutral' });
  });

  it('merge uses as the old openAssign did', () => {
    const f = folder({
      uses: [
        { instance: 'immich', key: 'library', label: 'Library', subpath: '', access: 'read', declared: true, read_only: false },
        { instance: 'nextcloud-family', key: 'ext', label: 'External storage', subpath: 'phones', access: 'write', declared: true, read_only: false },
        { instance: 'jellyfin', key: 'media', label: 'Media', subpath: '', access: 'write', declared: false, read_only: false },
        { instance: 'qbit', key: 'dl', label: 'Downloads', subpath: '', access: 'read', declared: false, read_only: true },
      ],
    });
    expect(
      mergeUses(f, {
        add: [
          { instance: 'immich', key: 'library', subpath: 'albums' },
          { instance: 'mealie', key: 'data', subpath: '', write: false },
        ],
        remove: [{ instance: 'nextcloud-family', key: 'ext' }],
      })
    ).toEqual([
      { instance: 'immich', key: 'library', subpath: 'albums' },
      { instance: 'jellyfin', key: 'media', write: true },
      { instance: 'qbit', key: 'dl' },
      { instance: 'mealie', key: 'data' },
    ]);
    expect(mergeUses(f, {})).toHaveLength(4);
    expect(mergeUses(folder(), { add: [{ instance: 'a', key: 'k', write: true }] })).toEqual([{ instance: 'a', key: 'k', write: true }]);
  });

  it('last check and op badges in words', () => {
    // The mockup's three folders.
    const photos = folder({
      last_check: { target: '/srv/photos', at: '2026-12-22T04:10:00Z', partial: false, entries: 1284 },
      last_op: rec({ op: 'folder_assign', ok: true, at: '2026-12-22T04:10:00Z' }),
    });
    const media = folder({ id: 'media', last_check: { target: '/tank/media', at: '2026-12-21T23:02:00Z', partial: true, entries: 9 } });
    const scans = folder({ id: 'scans' });
    const line = (c: ReturnType<typeof lastCheck>) => [c.when, ...(c.badge ? [c.badge.word] : [])].join(' · ');
    expect(line(lastCheck(photos, short))).toBe('22 Dec, 04:10 · apply ok');
    expect(lastCheck(photos, short).badge).toEqual({ word: 'apply ok', tone: 'success' });
    expect(line(lastCheck(media, short))).toBe('21 Dec, 23:02 · partial');
    expect(lastCheck(media, short).badge).toEqual({ word: 'partial', tone: 'warn' });
    expect(line(lastCheck(scans, short))).toBe('never');
    expect(lastCheck(scans, short).badge).toBeUndefined();

    const running = lastCheck(folder({ last_op: rec({ running: true, ok: false }) }), short);
    expect(running).toMatchObject({ when: 'never', badge: { word: 'apply running', tone: 'info' } });
    const undo = lastCheck(folder({ last_op: rec({ op: 'folder_undo' }) }), short);
    expect(undo.badge).toEqual({ word: 'undo ok', tone: 'success' });
    const other = lastCheck(folder({ last_op: rec({ op: 'folder_fix' }) }), short);
    expect(other.badge).toEqual({ word: 'folder_fix ok', tone: 'success' });
    const failed = lastCheck(folder({ last_op: rec({ ok: false, error: 'setfacl: Operation not supported' }) }), short);
    expect(failed).toMatchObject({ badge: { word: 'apply failed', tone: 'danger' }, error: 'setfacl: Operation not supported' });
    // Both: the op's badge leads, the partial one stays in badges.
    const both = lastCheck({ ...media, last_op: rec() }, short);
    expect(both.badge).toEqual({ word: 'apply ok', tone: 'success' });
    expect(both.badges).toEqual([
      { word: 'partial', tone: 'warn' },
      { word: 'apply ok', tone: 'success' },
    ]);
  });

  it('plan text as nodes', () => {
    expect(planText('**1,284 entries** under `/srv/photos`')).toEqual(['*', { em: '1,284 entries' }, '* under ', { code: '/srv/photos' }]);
    const nodes = planText('**1,284 entries** under `/srv/photos`');
    expect(nodes.filter((n) => typeof n === 'object' && 'code' in n)).toEqual([{ code: '/srv/photos' }]);
    expect(planText('<b>bold</b> and `*.example.org` and *this*')).toEqual([
      '<b>bold</b> and ',
      { code: '*.example.org' },
      ' and ',
      { em: 'this' },
    ]);
    expect(planText('')).toEqual([]);
  });

  it('op results, case for case', () => {
    expect(
      opResult(rec({ op: 'folder_undo', result: { entries: '1284', changed_since: '3', undo_snapshot: 'fd-family-photos-undo-20261222T1210' } }))
    ).toEqual({
      ok: true,
      text: [
        'Undone: 1,284 entries are back as they were before the fix; 3 changed since the fix and were left alone. Safety copy: ',
        { code: 'fd-family-photos-undo-20261222T1210' },
        '.',
      ],
      snapshot: 'fd-family-photos-undo-20261222T1210',
    });
    expect(opResult(rec({ op: 'folder_undo', result: { changed_since: '0' } })).text).toEqual([
      'Undone: 0 entries are back as they were before the fix.',
    ]);
    expect(opResult(rec({ result: { entries: '1284', add: '1', remove: '0', snapshot: 'fd-family-photos-20261222T1204' } }))).toEqual({
      ok: true,
      text: [
        'Verified: 0 entries differ. 1,284 entries changed, 1 use added, 0 removed. Snapshot ',
        { code: 'fd-family-photos-20261222T1204' },
        ' can undo it.',
      ],
      snapshot: 'fd-family-photos-20261222T1204',
    });
    expect(opResult(rec({ result: { entries: '2', add: '2' } })).text).toEqual(['Verified: 0 entries differ. 2 entries changed, 2 uses added, 0 removed.']);
    expect(opResult(rec({ result: { entries: '5' } })).text).toEqual(['Verified: 0 entries differ. 5 entries changed.']);
    expect(opResult(rec({ result: { bind: '192.168.1.0/24', key: 'Port 8080' } })).text).toEqual(['Port 8080 now binds 192.168.1.0/24.']);
    expect(opResult(rec({ result: { bind: '0.0.0.0' } })).text).toEqual(['The port now binds 0.0.0.0.']);
    expect(opResult(rec({ result: { add: '0', remove: '1' } })).text).toEqual(['Done: 0 uses added, 1 removed; nothing changed on disk.']);
    expect(opResult(rec({ result: {} })).text).toEqual(['Done.']);
    expect(opResult(rec({ warnings: ['w1'] })).warnings).toEqual(['w1']);

    expect(
      opResult(
        rec({
          ok: false,
          status: 500,
          error: 'setfacl: /srv/photos/2019: Operation not supported',
          rolled_back: true,
          output: 'tail',
          hint: 'Use a filesystem with ACLs',
          result: { snapshot: 'fd-family-photos-20261222T1204' },
        })
      )
    ).toEqual({
      ok: false,
      text: ['Permissions snapshot ', { code: 'fd-family-photos-20261222T1204' }, ' was saved before anything changed.'],
      snapshot: 'fd-family-photos-20261222T1204',
      error: 'setfacl: /srv/photos/2019: Operation not supported',
      status: 500,
      hint: 'Use a filesystem with ACLs',
      output: 'tail',
      rolledBack: true,
    });
    expect(opResult(rec({ ok: false, op: 'folder_undo', result: { undo_snapshot: 'u1' } })).snapshot).toBe('u1');
    expect(opResult(rec({ ok: false }))).toEqual({ ok: false, text: [], error: 'apply failed' });
  });
});
