/**
 * Op records for the sheet's tests, after the states drawn in the Plan 2
 * mockup (instance-update.html). Times are today's, built in the
 * browser's local clock, so "14:21" reads 14:21 in any timezone.
 */
import type { ImagePull, OpRecord, OpStep } from '@portcullis/api';

export const OP_ID = '0123456789abcdef';

/** An ISO timestamp at hh:mm:ss local time today. */
export function at(hh: number, mm: number, ss = 0): string {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), hh, mm, ss).toISOString();
}

const waiting = (key: string, label: string): OpStep => ({ key, label, state: 'waiting' });

const MB = 1_000_000;
const img = (ref: string, state: ImagePull['state'], done = 0, total = 0): ImagePull => ({
  ref,
  state,
  done,
  total,
  sized: total > 0,
});

/** firefly-iii's three images mid-pull: 312 of 690 MB, done, waiting. */
export const PULLING_IMAGES: ImagePull[] = [
  img('docker.io/fireflyiii/core:version-6.7.18', 'pulling', 312 * MB, 690 * MB),
  img('docker.io/fireflyiii/data-importer:version-1.8.2', 'done', 120 * MB, 120 * MB),
  img('docker.io/library/mariadb:11.8.2', 'waiting'),
];

/** firefly-iii updating: the pull step at 45 %, Stop available. */
export function running(over: Partial<OpRecord> = {}): OpRecord {
  return {
    op: 'update',
    op_id: OP_ID,
    at: at(14, 21),
    ok: false,
    running: true,
    stoppable: true,
    actor: 'admin@example.org',
    steps: [
      { key: 'check', label: 'Checking that the update can run', state: 'done', started_at: at(14, 21), ended_at: at(14, 21, 2) },
      {
        key: 'pull',
        label: 'Downloading the new images',
        state: 'running',
        percent: 45,
        detail: 'pulling 3 images',
        images: PULLING_IMAGES,
        started_at: at(14, 21, 2),
      },
      waiting('backup', 'Stopping the app and backing it up'),
      waiting('switch', 'Switching to the new template version'),
      waiting('start', 'Starting the app on the new version'),
      waiting('healthy', 'Waiting for the app to be healthy'),
      waiting('verify', "Checking the app (its health and the template's checks)"),
      waiting('finish', 'Finishing'),
    ],
    ...over,
  };
}

/** gitea, started by the window, failed after the switch and rolled back. */
export function failedAfterSwitch(): OpRecord {
  return {
    op: 'update',
    op_id: OP_ID,
    at: at(3, 12),
    ok: false,
    running: false,
    rolled_back: true,
    error: 'gitea: not healthy within 10 min',
    output: 'gitea  | 2026/12/21 03:05:12 cmd/migrate.go:40:runMigrate() [F] Failed to initialize ORM engine',
    steps: [
      { key: 'check', label: 'Checking that the update can run', state: 'done', started_at: at(3, 2), ended_at: at(3, 2, 2) },
      { key: 'pull', label: 'Downloading the new images', state: 'done', started_at: at(3, 2, 2), ended_at: at(3, 2, 20) },
      { key: 'backup', label: 'Stopping the app and backing it up', state: 'done', started_at: at(3, 2, 20), ended_at: at(3, 3, 1) },
      { key: 'switch', label: 'Switching to the new template version', state: 'undone', started_at: at(3, 3, 1), ended_at: at(3, 3, 2) },
      { key: 'start', label: 'Starting the app on the new version', state: 'done', started_at: at(3, 3, 2), ended_at: at(3, 3, 8) },
      {
        key: 'healthy',
        label: 'Waiting for the app to be healthy',
        state: 'failed',
        detail: 'gitea: not healthy within 10 min',
        started_at: at(3, 3, 8),
        ended_at: at(3, 13, 8),
      },
      waiting('verify', "Checking the app (its health and the template's checks)"),
      { key: 'undo:switch', label: 'Putting the previous template version back', state: 'done', started_at: at(3, 11, 0), ended_at: at(3, 11, 1) },
      { key: 'undo:restore', label: "Restoring the app's data from the backup", state: 'done', started_at: at(3, 11, 1), ended_at: at(3, 11, 53) },
      { key: 'undo:start', label: 'Starting the app on its previous version', state: 'done', started_at: at(3, 11, 53), ended_at: at(3, 12, 2) },
    ],
  };
}

/** firefly-iii stopped by the admin while pulling. */
export function stopped(): OpRecord {
  return {
    op: 'update',
    op_id: OP_ID,
    at: at(14, 24),
    ok: false,
    running: false,
    actor: 'admin@example.org',
    stopped_by: 'admin@example.org',
    stopped_at: at(14, 23),
    steps: [
      { key: 'check', label: 'Checking that the update can run', state: 'done', started_at: at(14, 21), ended_at: at(14, 21, 2) },
      {
        key: 'pull',
        label: 'Downloading the new images',
        state: 'stopped',
        percent: 45,
        images: PULLING_IMAGES.slice(0, 2),
        started_at: at(14, 21, 2),
        ended_at: at(14, 23),
      },
      waiting('backup', 'Stopping the app and backing it up'),
      waiting('switch', 'Switching to the new template version'),
      waiting('start', 'Starting the app on the new version'),
      waiting('healthy', 'Waiting for the app to be healthy'),
      waiting('verify', "Checking the app (its health and the template's checks)"),
      waiting('finish', 'Finishing'),
    ],
  };
}

/** The running record, ended in failure (the pull failed). */
export function failed(): OpRecord {
  const r = running();
  return {
    ...r,
    running: false,
    stoppable: false,
    at: at(14, 27),
    error: 'image fireflyiii/core:version-6.7.18: pull: unexpected EOF — nothing was updated',
    output: 'error: unexpected EOF',
    steps: r.steps!.map((s) =>
      s.key === 'pull'
        ? {
            ...s,
            state: 'failed',
            ended_at: at(14, 27),
            images: [
              img('docker.io/fireflyiii/core:version-6.7.18', 'failed', 312 * MB, 690 * MB),
              img('docker.io/fireflyiii/data-importer:version-1.8.2', 'done', 120 * MB, 120 * MB),
              img('docker.io/library/mariadb:11.8.2', 'cancelled'),
            ],
          }
        : s
    ),
  };
}

/** jellyfin on a worker, started by the window: one image waits for the worker. */
export function onWorker(): OpRecord {
  const r = running();
  return {
    ...r,
    at: at(3, 20),
    actor: undefined,
    steps: r.steps!.map((s) =>
      s.key === 'pull'
        ? {
            ...s,
            percent: 62,
            images: [
              img('docker.io/jellyfin/jellyfin:10.11.4', 'done', 400 * MB, 400 * MB),
              img('ghcr.io/linuxserver/ffmpeg:7.1.2', 'backoff'),
              img('docker.io/library/nginx:1.29.3', 'waiting'),
            ],
          }
        : s
    ),
  };
}

/** firefly-iii updated: every step done, with a result and a warning. */
export function updated(): OpRecord {
  const r = running();
  return {
    ...r,
    ok: true,
    running: false,
    stoppable: false,
    at: at(14, 26),
    result: { backup: 'firefly-iii-20261222-142102-update.tar.zst', instance: 'firefly-iii' },
    warnings: ['firefly-iii: the template dropped the setting SMTP_PORT'],
    // Go keeps a done pull's images (endLocked); the view hides them.
    steps: r.steps!.map((s) => ({
      ...s,
      state: 'done',
      percent: undefined,
      started_at: s.started_at ?? at(14, 22),
      ended_at: s.key === 'pull' ? at(14, 21, 26) : at(14, 26),
      images: s.images?.map((i) => ({ ...i, state: 'done', done: i.total || 1, total: i.total || 1, sized: true })),
    })),
  };
}
