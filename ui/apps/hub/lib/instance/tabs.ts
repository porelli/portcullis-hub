/**
 * The instance page's tab registry: the keys (the old UI's, so
 * `#apps/<id>/<tab>` links keep working through legacy.json), their labels,
 * which tabs an instance shows and how a `?tab=` value resolves.
 */
import type { CatalogEntry, InstanceView, RuntimeInfo } from '@portcullis/api';

export type TabKey =
  | 'overview'
  | 'updates'
  | 'backups'
  | 'database'
  | 'access'
  | 'settings'
  | 'logs'
  | 'groups'
  | 'filesharing'
  | 'usage'
  | 'ai'
  | 'vpn'
  | 'mail'
  | 'availability'
  | 'expert';

/** Every tab key, in the strip's order. */
export const TAB_KEYS: readonly TabKey[] = [
  'overview',
  'updates',
  'backups',
  'database',
  'access',
  'settings',
  'logs',
  'groups',
  'filesharing',
  'usage',
  'ai',
  'vpn',
  'mail',
  'availability',
  'expert',
];

export const TAB_LABELS: Record<TabKey, string> = {
  overview: 'Overview',
  updates: 'Updates',
  backups: 'Backups',
  database: 'Database',
  access: 'Access',
  settings: 'Settings',
  logs: 'Logs',
  groups: 'Groups',
  filesharing: 'File sharing',
  usage: 'Usage',
  ai: 'AI',
  vpn: 'VPN',
  mail: 'Mail',
  availability: 'Availability',
  expert: 'Expert',
};

/** The template has a person_secret option (the old templateHasPersonSecret). */
export function templateHasPersonSecret(t: CatalogEntry | undefined): boolean {
  const opts = (t && t.manifest && t.manifest.settings && t.manifest.settings.options) || [];
  return opts.some((o) => o.type === 'person_secret');
}

/** The tabs instance inst shows, in the strip's order. */
export function instanceTabs(
  inst: InstanceView,
  t: CatalogEntry | undefined,
  runtime: RuntimeInfo | undefined
): TabKey[] {
  const shown: Partial<Record<TabKey, boolean>> = {
    database: !!(inst.databases && inst.databases.length),
    filesharing: templateHasPersonSecret(t),
    // companions, chat or an unsupported note
    ai: !!(t && t.manifest && t.manifest.ai),
    vpn: !!(t && t.manifest && t.manifest.vpn),
    mail: !!(t && t.mail_provider),
    // availability (§20.6) is Kubernetes only
    availability: !!(runtime && runtime.runtime === 'kubernetes'),
  };
  return TAB_KEYS.filter((k) => shown[k] ?? true);
}

export interface ResolvedTab {
  tab: TabKey;
  /** An unknown `?tab=` value's inline note. */
  note?: string;
  /** `?tab=delete`: open the delete dialog over Overview. */
  openDelete?: boolean;
}

/** A `?tab=` value against the tabs the instance shows. */
export function resolveTab(param: string | null, tabs: readonly TabKey[]): ResolvedTab {
  if (param === 'delete') return { tab: 'overview', openDelete: true };
  if (!param) return { tab: 'overview' };
  if ((tabs as readonly string[]).includes(param)) return { tab: param as TabKey };
  return { tab: 'overview', note: 'No tab ' + param + ' for this app: showing Overview' };
}
