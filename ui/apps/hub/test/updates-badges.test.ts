import { describe, it, expect } from 'vitest';
import type { UpdatesList } from '@portcullis/api';
import { badgeCounts, updatesNavBadges } from '../lib/updates/badges';

describe('badgeCounts', () => {
  it('counts like the old tab', () => {
    const list: UpdatesList = {
      instances: [
        {
          instance: 'a',
          template: 't',
          enabled: true,
          mode: 'auto_minor',
          status: 'available',
          kind: 'minor',
          automatic: true,
          current: { images: {} },
          shared_files_mixed: false,
          changes: [],
        },
        {
          instance: 'b',
          template: 't',
          enabled: true,
          mode: 'auto_minor',
          status: 'failed',
          kind: 'patch',
          automatic: true,
          current: { images: {} },
          shared_files_mixed: false,
          changes: [],
        },
        {
          instance: 'c',
          template: 't',
          enabled: true,
          mode: 'auto_minor',
          status: 'database',
          kind: 'major',
          automatic: true,
          current: { images: {} },
          shared_files_mixed: false,
          changes: [],
        },
        {
          instance: 'd',
          template: 't',
          enabled: true,
          mode: 'auto_minor',
          status: 'mail',
          kind: 'minor',
          automatic: true,
          current: { images: {} },
          shared_files_mixed: false,
          changes: [],
          mail_held: true,
        },
        {
          instance: 'e',
          template: 't',
          enabled: true,
          mode: 'auto_minor',
          status: 'current',
          kind: undefined,
          automatic: true,
          current: { images: {} },
          shared_files_mixed: false,
          changes: [],
        },
      ],
      databases: [
        { instance: 'f', service: 's', engine: 'postgres', from: '15', to: '16', state: 'pending' },
        { instance: 'g', service: 's', engine: 'postgres', from: '15', to: '16', state: 'kept' },
      ],
      window: { start: '02:00', end: '04:00' },
      security_days: 3,
      last_sync: null,
      batch: undefined,
      counts: {},
    };

    const counts = badgeCounts(list);
    expect(counts).toEqual({ minor: 3, major: 1, db: 1 });
  });

  it('handles undefined list', () => {
    expect(badgeCounts(undefined)).toEqual({ minor: 0, major: 0, db: 0 });
  });
});

describe('updatesNavBadges', () => {
  it('labels: 3 patch or minor updates pending', () => {
    const badges = updatesNavBadges({ minor: 3, major: 0, db: 0 });
    expect(badges).toHaveLength(2);
    expect(badges[0]).toEqual({
      key: 'minor',
      tone: 'neutral',
      count: 3,
      label: '3 patch or minor updates pending',
      hook: 'upd-badge',
    });
    expect(badges[1]).toEqual({
      key: 'major',
      tone: 'danger',
      count: 0,
      label: '',
      hook: 'upd-badge',
    });
  });

  it('labels: 1 major update, 1 database upgrade pending', () => {
    const badges = updatesNavBadges({ minor: 0, major: 1, db: 1 });
    expect(badges).toHaveLength(2);
    expect(badges[0]).toEqual({
      key: 'minor',
      tone: 'neutral',
      count: 0,
      label: '',
      hook: 'upd-badge',
    });
    expect(badges[1]).toEqual({
      key: 'major',
      tone: 'danger',
      count: 2,
      label: '1 major update, 1 database upgrade pending',
      hook: 'upd-badge',
    });
  });

  it('labels: 2 major updates pending (db = 0)', () => {
    const badges = updatesNavBadges({ minor: 0, major: 2, db: 0 });
    expect(badges).toHaveLength(2);
    expect(badges[1]).toEqual({
      key: 'major',
      tone: 'danger',
      count: 2,
      label: '2 major updates pending',
      hook: 'upd-badge',
    });
  });
});
