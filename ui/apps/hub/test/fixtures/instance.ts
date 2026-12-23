/**
 * The instance page's fixtures: the data the approved
 * `instance-overview.html` mockup draws (plan3-apps/content/), as the
 * Hub's API answers it. nextcloud-family is the Overview frame (just set
 * up: the page flash, a running restart, one doctor finding);
 * homeassistant is the notices frame (last enable failed, can't run, a
 * refused Rootless Podman verdict); matrix-synapse is a template that
 * isn't installed and nextcloud-old an id nothing knows.
 */
import type { CatalogEntry, DoctorFinding, DoctorReport, InstanceView, OpRecord } from '@portcullis/api';
import type { CatalogMap } from '../../lib/apps/model';
import { appsCatalogList, appsInstances, fixtureInstance } from './apps';

export const FAMILY = 'nextcloud-family';

/** nextcloud-family with its two routers (web, office). */
export const familyInstance: InstanceView = {
  ...fixtureInstance(FAMILY),
  hosts: { nextcloud: 'family.example.org', office: 'family-office.example.org' },
};

export const HA_ERROR = "the template's compose file refers to a missing image.";
export const HA_REASONS = [
  'It needs host networking (network_mode: host) for mDNS discovery.',
  'It binds port 80 inside the container as root.',
];

/** homeassistant: the error state with a refused Rootless Podman verdict. */
export const haInstance: InstanceView = {
  ...fixtureInstance('homeassistant'),
  error: HA_ERROR,
  compat: { runtime: 'podman', status: 'refused', reasons: HA_REASONS },
};

/** GET /api/instances for the page tests. */
export const pageInstances: InstanceView[] = appsInstances.map((i) =>
  i.id === FAMILY ? familyInstance : i.id === 'homeassistant' ? haInstance : i
);

const matrix: CatalogEntry = {
  ...appsCatalogList.find((t) => t.id === 'gitea')!,
  id: 'matrix-synapse',
  template: 'matrix-synapse',
  enabled: false,
  instances: [],
};
matrix.manifest = { ...matrix.manifest, name: 'Matrix Synapse' };

/** GET /api/templates: the Apps list's catalog plus matrix-synapse (not installed). */
export const pageCatalogList: CatalogEntry[] = [...appsCatalogList, matrix];
export const pageCatalog: CatalogMap = Object.fromEntries(pageCatalogList.map((t) => [t.id, t]));

/** "Restarting · step 1 of 3 · 12 s": started 12 s before now. */
export function restartRunning(now: Date): OpRecord {
  const started = new Date(now.getTime() - 12_000).toISOString();
  return {
    op: 'restart',
    op_id: 'op-restart-1',
    at: started,
    ok: false,
    running: true,
    stoppable: true,
    steps: [
      { key: 'stop', label: 'Stop the containers', state: 'running', started_at: started },
      { key: 'start', label: 'Start the containers', state: 'waiting' },
      { key: 'check', label: 'Check it answers', state: 'waiting' },
    ],
  };
}

/** homeassistant's failed enable (22 Dec 07:41). */
export const haEnableFailed: OpRecord = {
  op: 'enable',
  op_id: 'op-ha-enable',
  at: '2026-12-22T07:41:00Z',
  ok: false,
  error: 'port 8123 is already in use',
  steps: [{ key: 'start', label: 'Start the containers', state: 'failed' }],
  stoppable: false,
};

const finding = (o: Partial<DoctorFinding> & Pick<DoctorFinding, 'fp' | 'title'>): DoctorFinding => ({
  kind: 'restarting',
  severity: 'warning',
  why: '',
  token: 't-' + o.fp,
  ...o,
});

/** GET /api/doctor: one finding for nextcloud-family, a muted one, and one for another app. */
export const pageDoctor: DoctorReport = {
  findings: [
    finding({ fp: 'f1', title: 'the office container keeps restarting', instances: [FAMILY] }),
    finding({
      fp: 'f2',
      title: 'a muted finding',
      instances: [FAMILY],
      muted: { reason: 'known', actor: 'alice', at: '2026-12-20T10:00:00Z' },
    }),
    finding({ fp: 'f3', title: 'gitea is old', instances: ['gitea'] }),
  ],
  counts: { warning: 2 },
  muted: 1,
  scans: [],
};

export const emptyDoctor: DoctorReport = { findings: [], counts: {}, muted: 0, scans: [] };
