/**
 * Update previews for the card's tests, after the Plan 2 mockups
 * (major-confirm.html: nextcloud's held major; instance-update.html: the
 * paused card after a failed update).
 */
import type { UpdatePreview, UpdatesList, UpdateView } from '@portcullis/api';

export const PLAN_HASH = 'plan-5c2f0e8a';
export const FAILED_OP_ID = 'fedcba9876543210';

/** nextcloud on auto_minor: its major update is held for the admin. */
export function heldMajor(over: Partial<UpdatePreview> = {}): UpdatePreview {
  return {
    instance: 'nextcloud',
    template: 'nextcloud',
    enabled: true,
    mode: 'auto_minor',
    status: 'available',
    kind: 'major',
    automatic: false,
    reason: 'its mode applies patch and minor updates only',
    since: '2026-12-18T11:05:00Z',
    current: {
      commit: 'e01b7a9c44d2f00d1e2b3c4d5e6f708192a3b4c5',
      recorded_at: '2026-12-02T03:40:00Z',
      images: { app: 'nextcloud:32.0.4-apache', redis: 'redis:7.4.2-alpine' },
    },
    target: {
      commit: '5c2f0e8a1b39aa77bb66cc55dd44ee33ff221100',
      images: { app: 'nextcloud:33.0.1-apache', redis: 'redis:8.0.3-alpine' },
    },
    changes: [
      {
        service: 'app',
        change: 'major',
        from: 'docker.io/library/nextcloud:32.0.4-apache@sha256:9c1e',
        to: 'docker.io/library/nextcloud:33.0.1-apache@sha256:41ad',
      },
      { service: 'redis', change: 'major', from: 'redis:7.4.2-alpine', to: 'redis:8.0.3-alpine' },
    ],
    template_major: { from: 2, to: 3 },
    databases: [],
    shared_files_mixed: false,
    plan_hash: PLAN_HASH,
    refusals: [],
    steps: [],
    dropped_settings: [],
    ...over,
  };
}

/** gitea: its last update failed and was rolled back (automatic updates paused). */
export function paused(over: Partial<UpdatePreview> = {}): UpdatePreview {
  return {
    ...heldMajor(),
    instance: 'gitea',
    template: 'gitea',
    status: 'failed',
    kind: 'minor',
    automatic: false,
    reason: undefined,
    template_major: undefined,
    changes: [{ service: 'gitea', change: 'minor', from: 'gitea/gitea:1.24.6', to: 'gitea/gitea:1.25.1' }],
    failed: {
      at: new Date(2026, 11, 21, 3, 12).toISOString(),
      error: 'gitea: not healthy within 10 min',
      archive: 'gitea-20261221-030212-update.tar.zst',
      op_id: FAILED_OP_ID,
    },
    ...over,
  };
}

/** The fleet list with one row (the card reads its `updating`). */
export function listOf(...rows: Partial<UpdateView>[]): UpdatesList {
  return {
    instances: rows.map((r) => ({ ...heldMajor(), ...r }) as UpdateView),
    window: { start: '03:00', end: '05:00' },
    security_days: 7,
    last_sync: null,
    counts: {},
    databases: [],
  };
}
