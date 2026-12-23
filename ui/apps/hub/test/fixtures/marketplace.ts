/**
 * The Marketplace fixtures: the cards the approved `marketplace.html`
 * mockup draws (plan3-apps/content/marketplace.html), as GET
 * /api/templates answers them, with the runtime and the Hub status its
 * header reads. The installed counts come from the Apps list fixture's
 * instances (appsInstances): Nextcloud has two, the others one, and
 * Mailcow and Matrix Synapse none.
 */
import type { CatalogEntry, HubStatus, Manifest, RuntimeInfo } from '@portcullis/api';

type Auth = Manifest['auth'];

const AUTH: Auth = {
  method: 'native-oidc',
  sso: true,
  group_access: true,
  group_admin: false,
  access_group: '',
  admin_group: '',
  notes: '',
};

function card(
  id: string,
  name: string,
  description: string,
  o: {
    category?: string;
    label?: string;
    rank?: number;
    source?: string;
    tags?: string[];
    multi?: boolean;
    auth?: Partial<Auth>;
    mail?: boolean;
    routerless?: boolean;
    compat?: CatalogEntry['compat'];
    instances?: string[];
  } = {}
): CatalogEntry {
  return {
    id,
    template: id,
    source: o.source ?? 'portcullis',
    manifest: {
      name,
      description,
      instances: o.multi ? 'multi' : 'single',
      icon: '',
      category: o.category ?? '',
      tags: o.tags ?? [],
      auth: { ...AUTH, ...o.auth },
      ports: [],
      env: [],
      keycloak_clients: [],
      config_files: [],
      urls: [],
    },
    enabled: !!o.instances?.length,
    mail_provider: !!o.mail,
    subdomains: [id],
    host_routers: null,
    host_form: '',
    hosts: null,
    instances: o.instances ?? [],
    category_label: o.label ?? '',
    category_rank: o.rank ?? 0,
    routerless: !!o.routerless,
    ...(o.compat ? { compat: o.compat } : {}),
  };
}

const FILES = { category: 'files', label: 'Files & documents', rank: 1 };
const MAIL = { category: 'mail', label: 'Mail', rank: 2 };
const MEDIA = { category: 'media', label: 'Media', rank: 3 };

export const MAILCOW_REASON = 'it needs host networking for port 25.';

/** GET /api/templates: three categories, then one card with no category (Other). */
export const mktCatalogList: CatalogEntry[] = [
  card('nextcloud', 'Nextcloud', 'Files, calendars, contacts and office documents for the whole family.', {
    ...FILES,
    tags: ['files', 'calendar', 'office'],
    multi: true,
    auth: { group_admin: true, method: 'oidc' },
    instances: ['nextcloud', 'nextcloud-family'],
  }),
  card('paperless', 'Paperless-ngx', 'Scan, index and archive every paper document, with full-text search.', {
    ...FILES,
    tags: ['documents', 'ocr'],
    auth: { sso: 'partial', method: 'proxy' },
    instances: ['paperless'],
  }),
  card('samba', 'Samba', 'Windows and Mac file shares and Time Machine backups, per-person passwords.', {
    ...FILES,
    tags: ['files', 'smb', 'time-machine'],
    multi: true,
    routerless: true,
    auth: { sso: false, method: 'smb' },
    instances: ['samba'],
  }),
  card('stalwart', 'Stalwart', 'An all-in-one mail and collaboration server (IMAP, JMAP, SMTP).', {
    ...MAIL,
    tags: ['mail', 'imap', 'jmap'],
    mail: true,
    auth: { sso: false, group_access: false, method: 'admin' },
    instances: ['stalwart'],
  }),
  card('mailcow', 'Mailcow', 'A Dockerised mail server suite with webmail and antispam.', {
    ...MAIL,
    source: 'community',
    tags: ['mail', 'webmail'],
    mail: true,
    auth: { sso: false, group_access: false, method: 'admin' },
    compat: { runtime: 'podman', status: 'refused', reasons: [MAILCOW_REASON] },
  }),
  card('jellyfin', 'Jellyfin', 'Stream your films, series and music to every screen.', {
    ...MEDIA,
    tags: ['video', 'music'],
    auth: { method: 'oidc' },
    instances: ['jellyfin'],
  }),
  card('immich', 'Immich', 'Self-hosted photo and video backup, with face and object search.', {
    ...MEDIA,
    tags: ['photos', 'mobile'],
    auth: { method: 'oidc' },
    instances: ['immich'],
  }),
  card('matrix-synapse', 'Matrix Synapse', 'A Matrix homeserver for chats, rooms and calls.', {
    ...MEDIA,
    source: 'community',
    tags: ['chat', 'matrix'],
    auth: { method: 'oidc' },
    compat: { runtime: 'podman', status: 'degraded', reasons: ['federation needs port 8448 open'] },
  }),
  card('kanboard', 'Kanboard', 'A simple kanban board for the family’s chores.', {
    tags: ['kanban'],
    auth: { method: 'oidc' },
  }),
];

/** GET /api/runtime: rootless Podman (the compat verdicts are for it). */
export const mktRuntime: RuntimeInfo = {
  runtime: 'podman',
  verified: true,
  engine: 'Podman Engine',
  engine_version: '5.0.0',
  mismatch: '',
  rootless: true,
  uid_map: null,
  gid_map: null,
  unprivileged_port_start: 1024,
  selinux: false,
};

/** GET /api/status: the header's "38 apps from 2 sources · 9 installed". */
export const mktStatus: HubStatus = { domain: 'example.org', enabled: 9, sources: 2, templates: 38 };
