/**
 * The Backups tab tests' shared pieces: the instance-tabs.html Backups
 * frame's archives, an ended op record, and the tab as the page renders it
 * (inside its data-ipane pane).
 */
import * as React from 'react';
import { waitFor } from '@testing-library/react';
import type { BackupView, OpRecord } from '@portcullis/api';
import { BackupsTab } from './backups-tab';
import { FAMILY, familyInstance } from '../../test/fixtures/instance';

const at = (d: number, h: number, m: number) => new Date(2026, 11, d, h, m).toISOString();

export const NEWEST = `${FAMILY}/2026-12-22T0300.tar.zst`;
export const BEFORE_UPDATE = `${FAMILY}/2026-12-21T1802.tar.zst`;
export const OLDER = `${FAMILY}/2026-12-21T0300.tar.zst`;

export function backup(archive: string, o: Partial<BackupView> = {}): BackupView {
  return {
    archive,
    instance: FAMILY,
    template: 'nextcloud',
    created_at: at(22, 3, 0),
    reason: 'scheduled',
    size: 2_400_000_000,
    instance_exists: true,
    in_core: 'offsite',
    ...o,
  };
}

/** The mockup's three archives, newest first. */
export const frameBackups: BackupView[] = [
  backup(NEWEST),
  backup(BEFORE_UPDATE, { created_at: at(21, 18, 2), reason: 'before update' }),
  backup(OLDER, { created_at: at(21, 3, 0), size: 2_300_000_000 }),
];

/** An op record that has ended. */
export function ended(opId: string, op: string, o: Partial<OpRecord> = {}): OpRecord {
  return { op, op_id: opId, at: at(23, 9, 0), ok: true, running: false, stoppable: false, steps: [], ...o };
}

/** The tab inside its pane, as the page renders it. */
export const Pane = () => (
  <div data-ipane="backups">
    <BackupsTab inst={familyInstance} />
  </div>
);

export const rowOf = (archive: string) =>
  waitFor(() => {
    const el = document.querySelector<HTMLElement>(`[data-bk-row="${CSS.escape(archive)}"]`);
    if (!el) throw new Error('no row for ' + archive);
    return el;
  });

export const panelOf = (archive: string) =>
  waitFor(() => {
    const el = document.querySelector<HTMLElement>(`[data-bk-panel="${CSS.escape(archive)}"]`);
    if (!el) throw new Error('no panel for ' + archive);
    return el;
  });

export const LIST = `GET /api/instances/${FAMILY}/backups`;
export const OP = `GET /api/instances/${FAMILY}/op`;
