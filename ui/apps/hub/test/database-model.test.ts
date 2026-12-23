import { describe, it, expect } from 'vitest';
import type { DBUpgradePreview, InstanceView, ServicePlan } from '@portcullis/api';
import {
  backupChoices,
  dbRows,
  isHeld,
  isCheckStep,
  planMethod,
  showSkip,
  skipTools,
  upgradeSteps,
} from '../lib/database/model';

const inst = (databases: InstanceView['databases']) => ({ id: 'vik', databases }) as unknown as InstanceView;

function plan(o: Partial<ServicePlan> = {}): ServicePlan {
  return {
    service: 'db',
    engine: 'postgres',
    from: 16,
    to: 17,
    volume: 'vik_db',
    volume_key: 'db',
    from_image: 'postgres:16',
    to_image: 'postgres:17',
    helper: 'ghcr.io/porelli/pc-pgupgrade:16-to-17@sha256:abc',
    from_path: '/var/lib/postgresql/data',
    to_path: '/var/lib/postgresql/17/docker',
    database_only_backup: true,
    ...o,
  };
}

function preview(o: Partial<DBUpgradePreview> = {}): DBUpgradePreview {
  return {
    instance: 'vik',
    services: [plan()],
    plan_hash: 'h1',
    typed: 'upgrade vik',
    backup_scopes: ['instance', 'database'],
    data_check_skippable: false,
    database_bytes: 1 << 20,
    refusals: [],
    steps: [],
    fresh_auth: null,
    ...o,
  };
}

describe('dbRows', () => {
  it('the old dbupgrade.js state words, — without data', () => {
    const rows = dbRows(
      inst([
        { service: 'db', engine: 'postgres', data_major: 16, target_major: 17, status: 'pending', upgradable: true, reason: 'r' },
        { service: 'redis', engine: 'redis', target_major: 7, status: 'current', upgradable: false },
        { service: 'x', engine: 'mariadb', data_major: '10.11', target_major: '11.4', status: 'weird', upgradable: false },
      ])
    );
    expect(rows.map((r) => [r.service, r.engine, r.data, r.template, r.state, r.words, r.reason])).toEqual([
      ['db', 'PostgreSQL', '16', '17', 'warn', 'upgrade available', 'r'],
      ['redis', 'redis', '—', '7', 'success', 'up to date', ''],
      ['x', 'MariaDB', '10.11', '11.4', 'info', 'weird', ''],
    ]);
    const words = ['fresh', 'keep', 'newer', 'no_path', 'failed'].map(
      (status) => dbRows(inst([{ service: 's', engine: 'postgres', target_major: 1, status, upgradable: false }]))[0]?.words
    );
    expect(words).toEqual(['no data yet', 'upgrade needed', 'held', 'held', 'rollback failed']);
    expect(dbRows(inst(undefined))).toEqual([]);
  });

  it('isHeld: a failed rollback', () => {
    expect(isHeld(inst([{ service: 'db', engine: 'postgres', target_major: 1, status: 'failed', upgradable: false }]))).toBe(true);
    expect(isHeld(inst([{ service: 'db', engine: 'postgres', target_major: 1, status: 'newer', upgradable: false }]))).toBe(false);
  });
});

describe('the preview', () => {
  it('upgradeSteps: the mockup words, one upgrade per service or hop', () => {
    expect(upgradeSteps(preview())).toEqual([
      'Stop the app and back it up',
      'Verify the backup',
      'Check the data',
      'Upgrade PostgreSQL 16 → 17',
      'Check the data again',
      'Start the app',
    ]);
    const hops = preview({
      services: [
        plan({
          service: 'db',
          engine: 'mariadb',
          from: '10.6',
          to: '11.4',
          helper: '',
          hops: [
            { from: '10.6', to: '10.11', image: 'mariadb:10.11' },
            { from: '10.11', to: '11.4', image: 'mariadb:11.4' },
          ],
        }),
      ],
    });
    expect(upgradeSteps(hops).slice(3, 5)).toEqual(['Upgrade MariaDB 10.6 → 10.11', 'Upgrade MariaDB 10.11 → 11.4']);
    expect(upgradeSteps(preview()).filter(isCheckStep)).toEqual(['Check the data', 'Check the data again']);
  });

  it('planMethod: pg_upgrade in the helper (no digest), or the server hop by hop', () => {
    expect(planMethod(plan())).toEqual({ kind: 'helper', image: 'ghcr.io/porelli/pc-pgupgrade:16-to-17' });
    expect(planMethod(plan({ helper: '', hops: [{ from: 1, to: 2, image: 'm:2' }] }))).toEqual({ kind: 'server', via: [] });
    expect(
      planMethod(
        plan({
          helper: '',
          hops: [
            { from: '10.6', to: '10.11', image: 'm' },
            { from: '10.11', to: '11.4', image: 'm' },
          ],
        })
      )
    ).toEqual({ kind: 'server', via: ['10.11'] });
  });

  it('showSkip only when the databases are big enough; its tools by engine', () => {
    expect(showSkip(preview())).toBe(false);
    expect(showSkip(preview({ data_check_skippable: true }))).toBe(true);
    expect(skipTools(preview())).toBe('pg_amcheck');
    expect(skipTools(preview({ services: [plan({ engine: 'mysql' })] }))).toBe('CHECK TABLE');
    expect(skipTools(preview({ services: [plan(), plan({ service: 'm', engine: 'mariadb' })] }))).toBe('pg_amcheck, CHECK TABLE');
    expect(skipTools(preview({ services: [plan({ engine: 'mongo' })] }))).toBe('');
  });

  it('backupChoices: none to choose unless the database-only backup is offered', () => {
    expect(backupChoices(preview({ backup_scopes: ['instance'] }))).toEqual([]);
    expect(backupChoices(preview()).map((c) => [c.value, c.label])).toEqual([
      ['instance', 'The whole instance (recommended)'],
      ['database', "Only the database volumes (shorter downtime; the app's other data isn't in this backup)"],
    ]);
  });
});
