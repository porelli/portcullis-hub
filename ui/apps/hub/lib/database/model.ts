/**
 * The Database tab's model (web/dbupgrade.js; contract §11.7 "db_upgrade",
 * §13.19): each declared database service's row in the old state words,
 * and the upgrade preview's plan line, steps, backup choice and the
 * data-check skip (shown only when the databases are big enough).
 */
import type { DBUpgradePreview, InstanceView, ServicePlan } from '@portcullis/api';
import { engineLabel } from '../updates/model';

export type DBTone = 'success' | 'info' | 'warn' | 'danger';

/** The old STATUS of web/dbupgrade.js: the badge's tone and its word. */
const STATUS: Record<string, [DBTone, string]> = {
  current: ['success', 'up to date'],
  fresh: ['info', 'no data yet'],
  pending: ['warn', 'upgrade available'],
  keep: ['warn', 'upgrade needed'],
  newer: ['danger', 'held'],
  no_path: ['danger', 'held'],
  failed: ['danger', 'rollback failed'],
};

export interface DBRow {
  service: string;
  /** The engine's name (PostgreSQL, MariaDB, …). */
  engine: string;
  /** The data's major, — when there is no data yet. */
  data: string;
  /** The template's major. */
  template: string;
  state: DBTone;
  words: string;
  reason: string;
  upgradable: boolean;
}

export function dbRows(inst: InstanceView): DBRow[] {
  return (inst.databases || []).map((d) => {
    const [state, words] = STATUS[d.status] || ['info', d.status];
    const data = d.data_major === undefined || d.data_major === null || d.data_major === '' || d.data_major === 0;
    return {
      service: d.service,
      engine: engineLabel(d.engine),
      data: data ? '—' : String(d.data_major),
      template: String(d.target_major),
      state,
      words,
      reason: d.reason || '',
      upgradable: !!d.upgradable,
    };
  });
}

/** A database's rollback failed: the instance is held until the hold is released. */
export function isHeld(inst: InstanceView): boolean {
  return (inst.databases || []).some((d) => d.status === 'failed');
}

/** How a service is upgraded: pg_upgrade in the helper image (no digest), or the server's own upgrade, hop by hop. */
export type PlanMethod = { kind: 'helper'; image: string } | { kind: 'server'; via: string[] };

export function planMethod(s: ServicePlan): PlanMethod {
  if (s.helper) return { kind: 'helper', image: s.helper.split('@')[0] ?? s.helper };
  const hops = s.hops || [];
  return { kind: 'server', via: hops.slice(0, -1).map((h) => String(h.to)) };
}

const CHECK_FIRST = 'Check the data';
const CHECK_AGAIN = 'Check the data again';

/** The upgrade's steps, in the mockup's words: one upgrade per service, or per hop. */
export function upgradeSteps(p: DBUpgradePreview): string[] {
  const upgrades: string[] = [];
  for (const s of p.services || []) {
    const hops = s.hops && s.hops.length ? s.hops : [{ from: s.from, to: s.to }];
    for (const h of hops) upgrades.push(`Upgrade ${engineLabel(s.engine)} ${String(h.from)} → ${String(h.to)}`);
  }
  return ['Stop the app and back it up', 'Verify the backup', CHECK_FIRST, ...upgrades, CHECK_AGAIN, 'Start the app'];
}

/** The data-check steps (the skip leaves them out). */
export function isCheckStep(step: string): boolean {
  return step === CHECK_FIRST || step === CHECK_AGAIN;
}

/** The data-check skip shows only when the database volumes are big enough (the Hub's data_check_skippable). */
export function showSkip(p: DBUpgradePreview): boolean {
  return !!p.data_check_skippable;
}

/** The data check's tools for the preview's engines (pg_amcheck, CHECK TABLE). */
export function skipTools(p: DBUpgradePreview): string {
  const engines = new Set((p.services || []).map((s) => s.engine));
  const tools: string[] = [];
  if (engines.has('postgres')) tools.push('pg_amcheck');
  if (engines.has('mariadb') || engines.has('mysql')) tools.push('CHECK TABLE');
  return tools.join(', ');
}

export type BackupScope = 'instance' | 'database';
export interface BackupChoice {
  value: BackupScope;
  label: string;
}

const BACKUP_LABELS: Record<BackupScope, string> = {
  instance: 'The whole instance (recommended)',
  database: "Only the database volumes (shorter downtime; the app's other data isn't in this backup)",
};

/** The backup's choices: none to choose (the whole instance) unless the preview offers more than one. */
export function backupChoices(p: DBUpgradePreview): BackupChoice[] {
  const scopes = p.backup_scopes || [];
  if (scopes.length < 2) return [];
  return scopes.map((value) => ({ value, label: BACKUP_LABELS[value] }));
}
