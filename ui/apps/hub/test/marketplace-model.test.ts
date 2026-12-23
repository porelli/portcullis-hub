import { describe, it, expect } from 'vitest';
import type { CatalogEntry, RuntimeInfo, UsageView } from '@portcullis/api';
import {
  categoryOf,
  matches,
  categoryCounts,
  cardBadges,
  compatLine,
  resourceNeeds,
  deepLink,
  type MktFilters,
} from '../lib/marketplace/model';

// Test fixtures from webui_marketplace_test.go
const runtime: RuntimeInfo = {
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
  context: undefined,
  admission: undefined,
  netpol: undefined,
};

const makeTemplate = (id: string, overrides: Partial<CatalogEntry> = {}): CatalogEntry => {
  const base: CatalogEntry = {
    id,
    template: id,
    source: 'portcullis',
    mail_provider: false,
    routerless: false,
    category_rank: 99,
    category_label: 'X',
    enabled: true,
    subdomains: null,
    host_routers: null,
    host_form: '',
    hosts: null,
    instances: null,
    compat: undefined,
    manifest: {
      name: id,
      description: '',
      icon: '',
      category: 'x',
      tags: null,
      instances: 'single',
      auth: { method: 'native-oidc', sso: false, group_access: false, group_admin: false, access_group: '', admin_group: '', notes: '', notes_html: '' },
      settings: undefined,
      ports: null,
      env: null,
      keycloak_clients: null,
      config_files: null,
      urls: null,
    },
  };
  return { ...base, ...overrides, manifest: { ...base.manifest, ...overrides.manifest } };
};

const CATALOG: CatalogEntry[] = [
  makeTemplate('nextcloud', {
    category_rank: 4,
    category_label: 'Files & storage',
    primary_only_reasons: ['is marked placement: primary_only', '<b>x</b>'],
    logo_url: '/api/catalog/nextcloud/logo.svg',
    screenshot_urls: ['/api/catalog/nextcloud/screenshots/0'],
    compat: { runtime: 'podman', status: 'refused', reasons: ['needs a privileged port', 'uses host networking'] },
    manifest: {
      name: 'Nextcloud',
      description: 'Files, calendars and contacts',
      icon: '☁',
      category: 'storage',
      tags: ['files', 'sync'],
      instances: 'multi',
      auth: {
        method: 'native-oidc',
        sso: true,
        group_access: true,
        group_admin: false,
        access_group: '',
        admin_group: '',
        notes: 'Sign in with Portcullis.\n\nMore.',
        notes_html: '<p>Sign in <b>with</b> Portcullis.</p>',
      },
      settings: {
        options: [
          { key: 'admin_email', label: 'Admin email', required: true, type: 'text' },
          { key: 'theme', label: 'Theme', required: false, type: 'text' },
        ],
      },
      ports: null,
      env: null,
      keycloak_clients: null,
      config_files: null,
      urls: null,
      links: { website: 'https://nextcloud.com/', source: 'https://github.com/nextcloud/server', source_note: '' },
      long_description: '',
      long_description_html: '<p>The <em>long</em> one.</p>',
      logo: '',
      resources: { min_memory_mib: 2048, min_disk_gib: 10 },
      screenshots: [{ file: 'a.png', caption: 'The files view' }],
      placement: 'primary_only',
    },
  }),
  makeTemplate('stalwart', {
    category_rank: 3,
    category_label: 'Mail',
    mail_provider: true,
    manifest: {
      name: 'Stalwart',
      description: 'Mail server',
      icon: '✉',
      category: 'mail',
      tags: ['smtp'],
      instances: 'single',
      auth: { method: 'native-oidc', sso: true, group_access: false, group_admin: false, access_group: '', admin_group: '', notes: '', notes_html: '' },
      settings: undefined,
      ports: null,
      env: null,
      keycloak_clients: null,
      config_files: null,
      urls: null,
      ai: {
        mcp: [
          {
            name: 'mail',
            label: 'Mail companion',
            kind: 'default',
            service: 'mail',
            router: 'mcp',
            identity: { mode: 'none' },
            modes: null,
            tools: { writes: null, confirm: null, never: null },
            upstream: 'http://localhost',
            source: 'builtin',
            protocol: null,
          },
        ],
      },
    },
  }),
  makeTemplate('immich', {
    category_rank: 5,
    category_label: 'Media',
    manifest: {
      name: 'Immich',
      description: 'Photo and video backup',
      icon: '📷',
      category: 'media',
      tags: ['photos'],
      instances: 'single',
      auth: { method: 'forward-auth', sso: 'partial', group_access: false, group_admin: false, access_group: '', admin_group: '', notes: '', notes_html: '' },
      settings: undefined,
      ports: null,
      env: null,
      keycloak_clients: null,
      config_files: null,
      urls: null,
    },
  }),
  makeTemplate('smb', {
    category_rank: 4,
    category_label: 'Files & storage',
    routerless: true,
    manifest: {
      name: 'File shares',
      description: 'SMB shares',
      icon: '🗂',
      category: 'storage',
      tags: ['smb'],
      instances: 'single',
      auth: { method: 'custom', sso: false, group_access: false, group_admin: false, access_group: '', admin_group: '', notes: '', notes_html: '' },
      settings: undefined,
      ports: null,
      env: null,
      keycloak_clients: null,
      config_files: null,
      urls: null,
    },
  }),
  makeTemplate('wireguard', {
    category_rank: 13,
    category_label: 'VPN',
    manifest: {
      name: 'WireGuard',
      description: 'A VPN',
      icon: '🔒',
      category: 'vpn',
      tags: [],
      instances: 'single',
      auth: { method: 'public', sso: false, group_access: false, group_admin: false, access_group: '', admin_group: '', notes: '', notes_html: '' },
      settings: undefined,
      ports: null,
      env: null,
      keycloak_clients: null,
      config_files: null,
      urls: null,
      vpn: {
        label: 'WireGuard VPN',
        ranges: null,
        ingress: { service: 'wireguard', proxy_protocol: 'none' },
        identity: { source: 'directory' },
        dns: {},
      },
    },
  }),
  makeTemplate('evil', {
    source: 'community',
    category_rank: 1000,
    category_label: 'Weird thing',
    logo_url: 'https://evil.example/x.svg',
    screenshot_urls: ['javascript:alert(1)'],
    manifest: {
      name: '<img src=x onerror=alert(1)>',
      description: '<b>bold</b>',
      icon: '<i>',
      category: 'weird-thing',
      tags: ['<script>'],
      instances: 'single',
      auth: { method: '<b>m</b>', sso: false, group_access: false, group_admin: false, access_group: '', admin_group: '', notes: '"onx=1', notes_html: '' },
      settings: undefined,
      ports: null,
      env: null,
      keycloak_clients: null,
      config_files: null,
      urls: null,
      links: { website: 'javascript:alert(1)', source: 'http://insecure.example/', source_note: '' },
    },
  }),
];

const installed = new Set(['immich']);

describe('marketplace model', () => {
  describe('search', () => {
    it('searches by name, description, and tags (case-insensitive, trimmed substring)', () => {
      const filters: MktFilters = { works: false, sso: false, ai: false, multi: false, noweb: false, installed: false };

      // All templates
      expect(CATALOG.filter(t => matches(t, '', filters, installed)).map(t => t.id)).toEqual([
        'nextcloud',
        'stalwart',
        'immich',
        'smb',
        'wireguard',
        'evil',
      ]);

      // Search "NEXT" (case-insensitive, trimmed)
      expect(CATALOG.filter(t => matches(t, '  NEXT ', filters, installed)).map(t => t.id)).toEqual(['nextcloud']);

      // Search "PHOTO" (in description)
      expect(CATALOG.filter(t => matches(t, 'PHOTO', filters, installed)).map(t => t.id)).toEqual(['immich']);

      // Search "smtp" (in tags)
      expect(CATALOG.filter(t => matches(t, 'smtp', filters, installed)).map(t => t.id)).toEqual(['stalwart']);

      // Review Focus 4: regex metacharacters are plain text
      expect(CATALOG.filter(t => matches(t, '(.*', filters, installed))).toHaveLength(0);

      // Review Focus 4: XSS attempt
      expect(CATALOG.filter(t => matches(t, '<img onerror=x>', filters, installed))).toHaveLength(0);

      // Review Focus 4: "next(" should work
      expect(CATALOG.filter(t => matches(t, 'next(', filters, installed))).toHaveLength(0);

      // Review Focus 4: "Immich " with trailing space
      expect(CATALOG.filter(t => matches(t, 'Immich ', filters, installed)).map(t => t.id)).toEqual(['immich']);
    });
  });

  describe('filters', () => {
    const noFilters: MktFilters = { works: false, sso: false, ai: false, multi: false, noweb: false, installed: false };

    it('filters by works', () => {
      const filters: MktFilters = { ...noFilters, works: true };
      expect(CATALOG.filter(t => matches(t, '', filters, installed)).map(t => t.id)).toEqual([
        'stalwart',
        'immich',
        'smb',
        'wireguard',
        'evil',
      ]);
    });

    it('filters by sso', () => {
      const filters: MktFilters = { ...noFilters, sso: true };
      expect(CATALOG.filter(t => matches(t, '', filters, installed)).map(t => t.id)).toEqual([
        'nextcloud',
        'stalwart',
        'immich',
      ]);
    });

    it('filters by ai', () => {
      const filters: MktFilters = { ...noFilters, ai: true };
      expect(CATALOG.filter(t => matches(t, '', filters, installed)).map(t => t.id)).toEqual(['stalwart']);
    });

    it('filters by multi', () => {
      const filters: MktFilters = { ...noFilters, multi: true };
      expect(CATALOG.filter(t => matches(t, '', filters, installed)).map(t => t.id)).toEqual(['nextcloud']);
    });

    it('filters by noweb', () => {
      const filters: MktFilters = { ...noFilters, noweb: true };
      expect(CATALOG.filter(t => matches(t, '', filters, installed)).map(t => t.id)).toEqual(['smb']);
    });

    it('filters by installed', () => {
      const filters: MktFilters = { ...noFilters, installed: true };
      expect(CATALOG.filter(t => matches(t, '', filters, installed)).map(t => t.id)).toEqual(['immich']);
    });

    it('combines filters (AND logic)', () => {
      const filters: MktFilters = { ...noFilters, sso: true, ai: false };
      expect(CATALOG.filter(t => matches(t, '', filters, installed)).map(t => t.id)).toEqual([
        'nextcloud',
        'stalwart',
        'immich',
      ]);
    });
  });

  describe('category order', () => {
    it('returns categories in the correct order (by rank, then label)', () => {
      const noFilters: MktFilters = { works: false, sso: false, ai: false, multi: false, noweb: false, installed: false };
      const counts = categoryCounts(CATALOG, '', noFilters, installed);

      // An ordered array (category_rank, then label), never object key order.
      expect(Array.isArray(counts)).toBe(true);
      expect(counts).toEqual([
        { slug: 'mail', count: 1 },
        { slug: 'storage', count: 2 },
        { slug: 'media', count: 1 },
        { slug: 'vpn', count: 1 },
        { slug: 'weird-thing', count: 1 },
      ]);
    });

    it('orders by category_rank whatever the list order, a tie by label', () => {
      const noFilters: MktFilters = { works: false, sso: false, ai: false, multi: false, noweb: false, installed: false };
      const reversed = [...CATALOG].reverse();
      expect(categoryCounts(reversed, '', noFilters, installed).map((c) => c.slug)).toEqual([
        'mail', 'storage', 'media', 'vpn', 'weird-thing',
      ]);
      // A numeric-looking slug would jump first in object key order; the array keeps the rank.
      const media = CATALOG.find((t) => categoryOf(t) === 'media')!;
      const numeric = { ...media, id: 'n1', category_rank: 500, category_label: 'Zeta', manifest: { ...media.manifest, category: '123' } };
      const tie = { ...media, id: 'n2', category_rank: 500, category_label: 'Alpha', manifest: { ...media.manifest, category: 'alpha' } };
      expect(categoryCounts([numeric, tie, ...CATALOG], '', noFilters, installed).map((c) => c.slug).slice(-3)).toEqual([
        'alpha', '123', 'weird-thing',
      ]);
    });
  });

  describe('other category', () => {
    it('places templates with no category into "Other", which comes last', () => {
      const nocat = makeTemplate('nocat', {
        category_rank: 1000,
        category_label: '',
        manifest: {
          name: 'Café board',
          description: 'no category',
          icon: '',
          category: '',
          tags: null,
          instances: 'single',
          auth: { method: 'native-oidc', sso: false, group_access: false, group_admin: false, access_group: '', admin_group: '', notes: '', notes_html: '' },
          settings: undefined,
          ports: null,
          env: null,
          keycloak_clients: null,
          config_files: null,
          urls: null,
        },
      });

      expect(categoryOf(nocat)).toBe('other');

      const withNocat = [...CATALOG, nocat];
      const noFilters: MktFilters = { works: false, sso: false, ai: false, multi: false, noweb: false, installed: false };
      const counts = categoryCounts(withNocat, '', noFilters, installed);

      expect(counts.at(-1)).toEqual({ slug: 'other', count: 1 });
    });

    it('handles NFD/NFC normalization (decomposed é matches precomposed)', () => {
      const nocat = makeTemplate('nocat', {
        manifest: {
          name: 'Café board',
          description: 'no category',
          icon: '',
          category: '',
          tags: null,
          instances: 'single',
          auth: { method: 'native-oidc', sso: false, group_access: false, group_admin: false, access_group: '', admin_group: '', notes: '', notes_html: '' },
          settings: undefined,
          ports: null,
          env: null,
          keycloak_clients: null,
          config_files: null,
          urls: null,
        },
      });

      const filters: MktFilters = { works: false, sso: false, ai: false, multi: false, noweb: false, installed: false };
      // Decomposed é: cafe\u0301 (e + combining acute accent)
      expect(matches(nocat, 'cafe\u0301', filters, installed)).toBe(true);
    });
  });

  describe('cards badges and compat', () => {
    it('returns correct badges for nextcloud', () => {
      const nextcloud = CATALOG.find(t => t.id === 'nextcloud')!;
      const badges = cardBadges(nextcloud);

      expect(badges.some(b => b.label === 'SSO' && b.meaning === 'Full Single Sign-On support')).toBe(true);
      expect(badges.some(b => b.label === 'Group Access')).toBe(true);
    });

    it('returns correct badges for stalwart (mail provider)', () => {
      const stalwart = CATALOG.find(t => t.id === 'stalwart')!;
      const badges = cardBadges(stalwart);

      expect(badges.some(b => b.label === 'SSO')).toBe(true);
      expect(badges.some(b => b.label === 'AI support')).toBe(true);
      expect(badges.some(b => b.label === 'Managed by Portcullis')).toBe(true);
    });

    it('returns correct badges for immich (partial SSO)', () => {
      const immich = CATALOG.find(t => t.id === 'immich')!;
      const badges = cardBadges(immich);

      expect(badges.some(b => b.label === 'SSO*' && b.meaning === 'Partial SSO via proxy auth header')).toBe(true);
    });

    it('returns correct badges for smb (no web page)', () => {
      const smb = CATALOG.find(t => t.id === 'smb')!;
      const badges = cardBadges(smb);

      expect(badges.some(b => b.label === 'No web page')).toBe(true);
    });

    it('returns compat line for refused templates', () => {
      const nextcloud = CATALOG.find(t => t.id === 'nextcloud')!;
      const compat = compatLine(nextcloud, runtime);

      expect(compat.verdict).toBe('refused');
      expect(compat.words).toBe("can't run here");
      expect(compat.reasons).toEqual(['needs a privileged port', 'uses host networking']);
    });

    it('returns compat line for ok templates', () => {
      const stalwart = CATALOG.find(t => t.id === 'stalwart')!;
      const compat = compatLine(stalwart, runtime);

      expect(compat.verdict).toBe('ok');
    });

    it('fails closed while the runtime is unknown: the template compat is authoritative', () => {
      const nextcloud = CATALOG.find(t => t.id === 'nextcloud')!;
      for (const rt of [undefined, null, { ...runtime, runtime: '' }]) {
        const compat = compatLine(nextcloud, rt);
        expect(compat.verdict).toBe('refused');
        expect(compat.reasons).toEqual(['needs a privileged port', 'uses host networking']);
      }
      // A known, different runtime makes the verdict moot.
      expect(compatLine(nextcloud, { ...runtime, runtime: 'docker' }).verdict).toBe('ok');
    });
  });

  describe('deep links', () => {
    it('handles ?filter=mail', () => {
      const result = deepLink({ filter: 'mail' }, CATALOG);
      expect(result.category).toBe('mail');
      expect(result.note).toBeUndefined();
    });

    it('handles ?id=nextcloud', () => {
      const result = deepLink({ id: 'nextcloud' }, CATALOG);
      expect(result.id).toBe('nextcloud');
      expect(result.note).toBeUndefined();
    });

    it('handles unknown ?filter=nosuch', () => {
      const result = deepLink({ filter: 'nosuch' }, CATALOG);
      expect(result.category).toBeUndefined();
      expect(result.note).toBe('No category nosuch: showing all');
    });

    it('handles unknown ?id=stalwartx', () => {
      const result = deepLink({ id: 'stalwartx' }, CATALOG);
      expect(result.id).toBeUndefined();
      expect(result.note).toBe('No app stalwartx: showing all');
    });
  });

  describe('resource warnings', () => {
    it('warns when server has less RAM than min_memory_mib', () => {
      const nextcloud = CATALOG.find(t => t.id === 'nextcloud')!;
      const host: UsageView = {
        sampled_at: null,
        interval_s: 0,
        stale: false,
        engine: { runtime: 'podman', verified: true },
        hosts: {
          primary: {
            name: 'primary',
            cpus: 4,
            memory_bytes: 1610612736, // 1.5 GiB
            disk_free_bytes: 8589934592, // 8 GiB
            cpu_used_cores: null,
            mem_used_bytes: null,
            blk_read_bps: null,
            blk_write_bps: null,
          },
        },
        apps: [],
        core: {
          instance: 'core',
          template: 'core',
          name: 'core',
          status: 'running',
          server: 'primary',
          jobs_done: 0,
          jobs_failed: 0,
          totals: { cpu_cores: null, mem_bytes: null, mem_limit_bytes: null, cpu_limit_cores: null, pids: null, pids_limit: null, net_rx_bps: null, net_tx_bps: null, blk_read_bps: null, blk_write_bps: null },
          partial: false,
          containers: [],
        },
        unknown_projects: [],
        not_shown: 0,
        over_limit: 0,
        metrics_scraped: false,
        window: '',
      };

      const needs = resourceNeeds(nextcloud, host);
      // Structured: the need and its warning; together the old sentence.
      expect(needs).toEqual([
        { need: 'needs ≥ 2 GiB RAM', warn: 'more than this server has (1.5 GiB)' },
        { need: 'needs ≥ 10 GiB free disk', warn: 'more than this server has free (8 GiB)' },
      ]);
      expect(needs.map((n) => n.need + ' ' + n.warn)).toEqual([
        'needs ≥ 2 GiB RAM more than this server has (1.5 GiB)',
        'needs ≥ 10 GiB free disk more than this server has free (8 GiB)',
      ]);
      // Usage not read yet: the needs, no warning.
      expect(resourceNeeds(nextcloud, undefined).map((n) => n.warn)).toEqual(['', '']);
    });

    it('no warnings when server has enough resources', () => {
      const nextcloud = CATALOG.find(t => t.id === 'nextcloud')!;
      const host: UsageView = {
        sampled_at: null,
        interval_s: 0,
        stale: false,
        engine: { runtime: 'podman', verified: true },
        hosts: {
          primary: {
            name: 'primary',
            cpus: 8,
            memory_bytes: 4294967296, // 4 GiB
            disk_free_bytes: 21474836480, // 20 GiB
            cpu_used_cores: null,
            mem_used_bytes: null,
            blk_read_bps: null,
            blk_write_bps: null,
          },
        },
        apps: [],
        core: {
          instance: 'core',
          template: 'core',
          name: 'core',
          status: 'running',
          server: 'primary',
          jobs_done: 0,
          jobs_failed: 0,
          totals: { cpu_cores: null, mem_bytes: null, mem_limit_bytes: null, cpu_limit_cores: null, pids: null, pids_limit: null, net_rx_bps: null, net_tx_bps: null, blk_read_bps: null, blk_write_bps: null },
          partial: false,
          containers: [],
        },
        unknown_projects: [],
        not_shown: 0,
        over_limit: 0,
        metrics_scraped: false,
        window: '',
      };

      expect(resourceNeeds(nextcloud, host)).toEqual([
        { need: 'needs ≥ 2 GiB RAM', warn: '' },
        { need: 'needs ≥ 10 GiB free disk', warn: '' },
      ]);
    });
  });

  describe('counts follow search and filters', () => {
    it('returns zero counts when search matches nothing', () => {
      const filters: MktFilters = { works: false, sso: false, ai: false, multi: false, noweb: false, installed: false };
      const counts = categoryCounts(CATALOG, 'kanban', filters, installed);

      // Every category is still listed, each at 0, since "kanban" matches nothing.
      expect(counts.length).toBe(5);
      counts.forEach(({ count }) => {
        expect(count).toBe(0);
      });
    });
  });
});
