/**
 * Plan 7g Task 2: the Template sources model. A row's Last sync, the sync
 * summary and missing line (the mockup's words), and the header status.
 * Times are Hub time: the Hub's zone is Europe/Rome while the browser is
 * in Pacific/Auckland, and every time reads in the Hub's zone.
 */
process.env.TZ = 'Pacific/Auckland';

import { describe, it, expect } from 'vitest';
import type { SourceSyncStatus, SourceView } from '@portcullis/api';
import { shortHubDateTime } from '../lib/time/hub-time';
import {
  NAME_HINT,
  NAME_RE,
  TRIGGER_WORDS,
  URL_HINT,
  URL_RE,
  missingText,
  rowSync,
  sourcesCount,
  sourcesStatus,
  syncSummary,
  syncSummaryParts,
} from '../lib/hub-settings/sources/model';

const NOW = Date.parse('2026-12-22T12:00:00Z');
// 22 Dec, 06:00 in Rome (UTC+1); 18:00 in Auckland.
const AT = '2026-12-22T05:00:00Z';
const short = (iso: string) => shortHubDateTime(iso, 'Europe/Rome', NOW);
/** The Hub's fixed words for a failed pull (internal/hub/sources.go SyncSources), never git's output. */
const PULL_FAILED =
  'git pull --ff-only failed (unreachable remote, or local edits from Expert mode block the fast-forward; see the Hub log) — the previous version is kept';

/** The mockup's last sync: portcullis updated, my-templates failed, recipes missing. */
const LAST: SourceSyncStatus = {
  trigger: 'startup',
  running: false,
  started_at: '2026-12-22T04:59:40Z',
  finished_at: AT,
  started_unix: 1,
  finished_unix: 2,
  ok: false,
  sources: [
    {
      name: 'portcullis',
      ok: true,
      updated: true,
      before: 'aaaaaaaaaaaaaaaa',
      after: '3f4edb3e1a2c9d8e7f6a',
    },
    {
      name: 'my-templates',
      ok: false,
      updated: false,
      error: PULL_FAILED,
    },
  ],
  missing_templates: ['recipes'],
};

const UP_TO_DATE: SourceSyncStatus = {
  ...LAST,
  ok: true,
  sources: [
    {
      name: 'portcullis',
      ok: true,
      updated: false,
      before: 'abc',
      after: 'abc',
    },
    { name: 'my-templates', ok: false, updated: false },
  ],
  missing_templates: [],
};

const src = (name: string): SourceView => ({
  name,
  url: 'https://example.org/t.git',
  credentials: false,
  default: false,
  apps: [],
});

describe('sources model', () => {
  it('row results in words', () => {
    // The mockup's two rows.
    expect(rowSync('portcullis', UP_TO_DATE)).toEqual({
      variant: 'success',
      word: 'up to date',
    });
    expect(rowSync('my-templates', LAST)).toEqual({
      variant: 'warn',
      word: 'kept the previous version',
      detail: PULL_FAILED,
    });
    expect(rowSync('portcullis', LAST)).toEqual({
      variant: 'success',
      word: 'updated to 3f4edb3e1a2c',
    });
    // A failure without the Hub's text.
    expect(rowSync('my-templates', UP_TO_DATE)).toEqual({
      variant: 'warn',
      word: 'kept the previous version',
      detail: 'failed',
    });
    // Review Focus 4: no sync, or a source added after the last one: "—", never "failed".
    expect(rowSync('portcullis', null)).toEqual({
      variant: 'secondary',
      word: '—',
    });
    expect(rowSync('portcullis', undefined)).toEqual({
      variant: 'secondary',
      word: '—',
    });
    expect(rowSync('added-later', LAST)).toEqual({
      variant: 'secondary',
      word: '—',
    });
  });

  it('summary and missing line', () => {
    expect(new Intl.DateTimeFormat().resolvedOptions().timeZone).toBe('Pacific/Auckland');
    expect(syncSummary(LAST, short)).toEqual({
      state: 'incomplete',
      text: 'Last sync (start-up): incomplete · 22 Dec, 06:00 · portcullis updated to 3f4edb3e1a2c; my-templates kept the previous version.',
    });
    expect(syncSummary({ ...UP_TO_DATE, trigger: 'api' }, short)).toEqual({
      state: 'ok',
      text: 'Last sync (Sync all): ok · 22 Dec, 06:00 · portcullis up to date; my-templates kept the previous version.',
    });
    expect(syncSummary(null, short)).toEqual({
      state: 'none',
      text: 'No sync since the Hub started.',
    });
    // Running: finished_at is Go's zero time, the start is shown.
    expect(
      syncSummary(
        {
          ...LAST,
          trigger: 'signal',
          running: true,
          ok: false,
          finished_at: '0001-01-01T00:00:00Z',
          sources: [],
        },
        short
      )
    ).toEqual({
      state: 'running',
      text: 'Last sync (upgrade): running… · 22 Dec, 05:59.',
    });
    // An unknown trigger shows itself.
    expect(TRIGGER_WORDS.startup).toBe('start-up');
    expect(syncSummary({ ...UP_TO_DATE, trigger: 'cron' as SourceSyncStatus['trigger'] }, short).text).toMatch(
      /^Last sync \(cron\): ok · /
    );

    expect(missingText(LAST)).toBe('Enabled apps without a valid template (denied until fixed): recipes.');
    expect(missingText({ ...LAST, missing_templates: ['recipes', 'wiki'] })).toBe(
      'Enabled apps without a valid template (denied until fixed): recipes, wiki.'
    );
    expect(missingText(UP_TO_DATE)).toBe('');
    expect(missingText({ ...LAST, missing_templates: undefined })).toBe('');
    expect(missingText(null)).toBe('');
  });

  it('header status line', () => {
    const two = [src('portcullis'), src('my-templates')];
    expect(sourcesStatus(two, UP_TO_DATE, short)).toBe('2 template sources · last sync 22 Dec, 06:00: ok');
    expect(sourcesStatus(two, LAST, short)).toBe('2 template sources · last sync 22 Dec, 06:00: incomplete');
    expect(sourcesStatus([src('portcullis')], { ...LAST, running: true, finished_at: '0001-01-01T00:00:00Z' }, short)).toBe(
      '1 template source · last sync 22 Dec, 05:59: running…'
    );
    expect(sourcesStatus(two, null, short)).toBe('2 template sources · no sync since the Hub started');
    expect(sourcesStatus([], null, short)).toBe('0 template sources · no sync since the Hub started');
    // The count alone (the last sync can't be read).
    expect(sourcesCount(two)).toBe('2 template sources');
    expect(sourcesCount([src('portcullis')])).toBe('1 template source');
    expect(sourcesCount([])).toBe('0 template sources');
  });

  it('summary parts join to the summary text', () => {
    const running = { ...LAST, running: true, finished_at: '0001-01-01T00:00:00Z', sources: [] };
    expect(syncSummaryParts(LAST, short)).toEqual({
      state: 'incomplete',
      prefix: 'Last sync (start-up): ',
      word: 'incomplete',
      rest: ' · 22 Dec, 06:00 · portcullis updated to 3f4edb3e1a2c; my-templates kept the previous version.',
    });
    expect(syncSummaryParts(running, short)).toEqual({
      state: 'running',
      prefix: 'Last sync (start-up): ',
      word: 'running…',
      rest: ' · 22 Dec, 05:59.',
    });
    expect(syncSummaryParts(null, short)).toEqual({ state: 'none', prefix: 'No sync since the Hub started.', word: '', rest: '' });
    for (const l of [LAST, UP_TO_DATE, running, null]) {
      const p = syncSummaryParts(l, short);
      expect(p.prefix + p.word + p.rest).toBe(syncSummary(l, short).text);
    }
  });

  it('name and URL hints mirror the Hub', () => {
    expect(NAME_RE.test('my-templates')).toBe(true);
    expect(NAME_RE.test('a_b9')).toBe(true);
    expect(NAME_RE.test('-x')).toBe(false);
    expect(NAME_RE.test('My')).toBe(false);
    expect(NAME_RE.test('a'.repeat(64))).toBe(true); // the Hub's templates.IDRe allows 64
    expect(NAME_RE.test('a'.repeat(65))).toBe(false);
    expect(NAME_HINT).toBe('Use lowercase letters, digits, - and _.');
    for (const ok of ['https://git.example.org/me/t.git', 'http://h/x', 'ssh://git@h/x.git', 'git@github.com:me/t.git'])
      expect(URL_RE.test(ok)).toBe(true);
    for (const bad of ['ftp://h/x', 'https://h/a b', 'file:///etc', 'just-text', '']) expect(URL_RE.test(bad)).toBe(false);
    expect(URL_HINT).toBe('An https://, http://, ssh:// or user@host:path URL.');
  });
});
