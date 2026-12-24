/**
 * The Doctor page's test fixtures: a fixed clock (22 Dec 2026, 12:00 UTC)
 * and the Plan 5 mockup's findings (doctor.html): one problem, three
 * warnings, two notes and one muted warning, with the report around them.
 */
import type { DoctorFinding, DoctorReport } from '@portcullis/api';
import { json, makeSession, mockApi, type Route } from '../../../../packages/ui/test/session-fixture';

export const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);

export function finding(o: Partial<DoctorFinding> = {}): DoctorFinding {
  return {
    fp: 'fp-x',
    kind: 'x',
    severity: 'warning',
    title: 'A finding',
    why: 'Why it matters.',
    token: 'tok-x',
    ...o,
  };
}

export const diskFull = finding({
  fp: 'fp-disk',
  kind: 'disk_full',
  severity: 'problem',
  title: 'The disk with `/srv/photos` is nearly full.',
  why: '97 % used, 31 GiB free of 3.6 TiB. Apps that write to it fail once it is full.',
  fix_text: 'Free space on that disk, or move a shared folder to another one.',
  instances: ['immich', 'nextcloud-family'],
  folders: ['family-photos'],
  paths: ['/srv/photos'],
  fix_class: 'explain',
  steps: [
    "Open Usage → Storage and look at the disk's largest items.",
    "Delete what you don't need inside the apps (old photos, trash, versions).",
    'Or move *Family photos* to a bigger disk under Settings → Storage.',
  ],
  link: {
    instance: '',
    option: '',
    hash: '#usage/storage',
    open: { route: '/usage/', params: { view: 'storage' }, label: 'Open Usage → Storage' },
  },
  token: 'tok-disk',
});

export const hostNet = finding({
  fp: 'fp-hostnet',
  kind: 'lan_only_host_network',
  severity: 'warning',
  title: 'Immich: LAN-only port `2283` uses host networking (`network_mode: host`).',
  why: "With host networking the port listens on every address of the server, so the LAN-only rule can't keep it off the internet-facing address.",
  fix_text: 'Bind the port to one LAN address.',
  instances: ['immich'],
  fix_class: 'one_click',
  fix_kind: 'rebind_port',
  fixes: [{ kind: 'rebind_port', label: 'Rebind…', params: [{ name: 'address', label: 'LAN address to bind to' }] }],
  steps: ['Bind the port to one LAN address.'],
  link: {
    instance: 'immich',
    option: '',
    tab: 'settings',
    hash: '#apps/immich/settings',
    open: { route: '/apps/instance/', params: { id: 'immich', tab: 'settings' }, label: 'Open Settings tab' },
  },
  token: 'tok-hostnet',
});

export const noBackup = finding({
  fp: 'fp-backup',
  kind: 'core_backup_stale',
  severity: 'warning',
  title: 'No core backup to the backup destination in the last 26 hours.',
  why: 'The last offsite run that core recorded finished on 20 Dec 2026, 02:41. A failed run writes no record.',
  fix_class: 'explain',
  steps: ['Open Backups → Core backups.'],
  link: {
    instance: '',
    option: '',
    hash: '#backups/core',
    open: { route: '/backups/', params: { section: 'core' }, label: 'Open Backups → Core backups' },
  },
  token: 'tok-backup',
});

export const folderDrift = finding({
  fp: 'fp-drift',
  kind: 'folder_drift',
  severity: 'warning',
  title: 'Nextcloud · Family: shared folder Family media changed on disk.',
  why: 'Its owner or permissions differ from what the last fix set: 214 entries were changed by something outside Portcullis.',
  instances: ['nextcloud-family'],
  folders: ['family-media'],
  fix_class: 'one_click',
  fix_kind: 'reapply_folder',
  more_fix_kinds: ['undo_folder'],
  fixes: [
    { kind: 'reapply_folder', label: 'Apply again…' },
    { kind: 'undo_folder', label: 'Undo last fix…' },
  ],
  steps: ['Apply the folder again.'],
  partial: true,
  token: 'tok-drift',
});

export const outsideRoots = finding({
  fp: 'fp-roots',
  kind: 'outside_bind_roots',
  severity: 'info',
  title: 'Jellyfin (`/mnt/media`) is outside the bind roots.',
  why: "The Hub can't check who else writes there, and backups skip it.",
  instances: ['jellyfin'],
  paths: ['/mnt/media'],
  fix_class: 'one_click',
  fix_kind: 'manage_as_folder',
  fixes: [{ kind: 'manage_as_folder', label: 'Manage as shared folder…' }],
  token: 'tok-roots',
});

export const leaver = finding({
  fp: 'fp-leaver',
  kind: 'app_leaver',
  severity: 'info',
  title: 'Gitea reports: `mark` left the family but still has a Gitea account.',
  why: "Gitea signs people in with its own OAuth tokens, so the Hub can't revoke them. Deactivate or delete the account in Gitea, then dismiss it here.",
  instances: ['gitea'],
  fix_class: 'link',
  dismiss: [{ instance: 'gitea', companion: 'gitea-ai', user: 'mark' }],
  link: {
    instance: 'gitea',
    option: '',
    hash: '#apps/gitea',
    open: { route: '/apps/instance/', params: { id: 'gitea' }, label: 'Open app' },
  },
  token: 'tok-leaver',
});

export const mutedHA = finding({
  fp: 'fp-ha',
  kind: 'lan_only_host_network',
  severity: 'warning',
  title: 'Home Assistant: LAN-only port `8123` uses host networking (`network_mode: host`).',
  why: 'With host networking the port listens on every address of the server.',
  instances: ['homeassistant'],
  fix_class: 'one_click',
  fix_kind: 'rebind_port',
  fixes: [{ kind: 'rebind_port', label: 'Rebind…' }],
  muted: { actor: 'admin@example.org', at: '2026-12-12T10:02:00Z', reason: 'known, handled by the firewall' },
  token: 'tok-ha',
});

export const ALL = [diskFull, hostNet, noBackup, folderDrift, outsideRoots, leaver, mutedHA];

/** The report around findings, with the counts the Hub would send. */
export function report(findings: DoctorFinding[] = ALL, o: Partial<DoctorReport> = {}): DoctorReport {
  const counts: Record<string, number> = { problem: 0, warning: 0, info: 0 };
  for (const f of findings) if (!f.muted) counts[f.severity] = (counts[f.severity] || 0) + 1;
  return {
    findings,
    counts,
    muted: findings.filter((f) => f.muted).length,
    scans: [
      { target: '/srv', at: '2026-12-22T04:00:00Z', partial: false, entries: 10 },
      { target: '/mnt/media', at: '2026-12-21T04:00:00Z', partial: false, entries: 3 },
    ],
    ...o,
  };
}

export const FOLDERS = {
  folders: [
    { id: 'family-photos', name: 'Family photos' },
    { id: 'family-media', name: 'Family media' },
  ],
};

/** The Doctor page's API: the session, the report r, the folders' names, no instances. */
export function serveDoctor(r: DoctorReport, over: Record<string, Route> = {}) {
  return mockApi({
    'GET /api/session': () => json(makeSession()),
    'GET /api/doctor': () => json(r),
    'GET /api/folders': () => json(FOLDERS),
    'GET /api/instances': () => json([]),
    'GET /api/instances/ops': () => json({}),
    ...over,
  });
}
