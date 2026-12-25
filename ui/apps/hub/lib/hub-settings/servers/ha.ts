/**
 * Settings → Servers → High availability, the pure model (contract §20.1
 * "The HA page"; D4, D5, D13): the old web/ha.js's ITEM_LABEL, LEVEL,
 * ROBUST, the quorum pills and needsConfirm, verbatim, with the guarantee
 * from guarantee_code (never a compare of its text). Anything outside a
 * list is never green: an unknown N−1 level is red "unknown", an unknown
 * robustness or guarantee code is warn.
 */
import type { HAView, ServerView } from '@portcullis/api';
import { clusterCount, type Tone, type Word } from './model';

const has = (o: object, k: unknown): k is string => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);

/** The checklist items' labels, verbatim. */
export const ITEM_LABEL: Readonly<Record<string, string>> = {
  nodes: '3 or more nodes',
  servers: '3 or more servers',
  storage: 'Storage nodes',
  ingress: 'Ingress nodes',
  backup_destination: 'Offsite backup destination',
  n_minus_1: 'N−1 check',
  watchdog: 'Watchdogs (fencing)',
  site_gateway: 'A reachable node at every site',
  site_rtt: 'Servers within 100 ms of each other',
};

/** An item's label; an unknown id reads as itself. */
export function itemLabel(id: string): string {
  return has(ITEM_LABEL, id) ? ITEM_LABEL[id]! : String(id ?? '');
}

/** N−1 levels: unknown (the check couldn't judge) is shown as red. */
export const LEVEL: Readonly<Record<'green' | 'yellow' | 'red' | 'unknown', Word>> = {
  green: { tone: 'success', word: 'green' },
  yellow: { tone: 'warn', word: 'yellow' },
  red: { tone: 'danger', word: 'red' },
  unknown: { tone: 'danger', word: 'unknown' },
};

/** A node's N−1 level (its data-n1-level key) and badge; outside the list = unknown. */
export function levelOf(v: unknown): { level: keyof typeof LEVEL } & Word {
  const level = has(LEVEL, v) ? (v as keyof typeof LEVEL) : 'unknown';
  return { level, ...LEVEL[level] };
}

/** Replicated volumes' robustness tones, verbatim. */
export const ROBUST: Readonly<Record<string, Tone>> = {
  healthy: 'success',
  degraded: 'warn',
  faulted: 'danger',
};

/** A volume's badge: its tone (warn when unknown) and word ("unknown" when none). */
export function robustOf(r: unknown): Word {
  return {
    tone: has(ROBUST, r) ? ROBUST[r]! : 'warn',
    word: typeof r === 'string' && r ? r : 'unknown',
  };
}

/** The guarantee badge per guarantee_code (the mockup's words). */
export const GUARANTEE: Readonly<Record<HAView['guarantee_code'], Word>> = {
  zero_loss: { word: 'Zero loss on one failure', tone: 'success' },
  degraded: {
    word: 'One failure may lose the last seconds of writes',
    tone: 'warn',
  },
};

/** The guarantee badge; an unknown code shows the guarantee text, warn. */
export function guaranteeBadge(v: Pick<HAView, 'guarantee_code' | 'guarantee'>): Word {
  if (has(GUARANTEE, v.guarantee_code)) return GUARANTEE[v.guarantee_code as HAView['guarantee_code']];
  return { word: v.guarantee || 'unknown', tone: 'warn' };
}

/** The quorum badges' order and names. */
export const QUORUM: readonly (readonly [keyof HAView['quorum'], string])[] = [
  ['etcd', 'etcd'],
  ['vault', 'Vault'],
  ['sentinel', 'Sentinel'],
];

/** "etcd 3/3" success; a majority but not all, warn; below a majority (or no voters), danger. */
export function quorumBadge(name: string, v?: { voters: number; healthy: number } | null): Word {
  const q = v || { voters: 0, healthy: 0 };
  // A majority of the voters healthy keeps the quorum.
  const ok = q.voters > 0 && q.healthy * 2 > q.voters;
  return {
    word: name + ' ' + q.healthy + '/' + q.voters,
    tone: ok ? (q.healthy === q.voters ? 'success' : 'warn') : 'danger',
  };
}

/**
 * The old needsConfirm: turning maintenance on for server name leaves
 * fewer than 3 servers working (Ready, not in maintenance).
 */
export function needsConfirm(v: Pick<HAView, 'nodes'>, name: string): boolean {
  const n = (v.nodes || []).find((x) => x.name === name);
  if (!n || n.role !== 'server') return false;
  const left = (v.nodes || []).filter((x) => x.role === 'server' && x.name !== name && x.ready && !x.maintenance).length;
  return left < 3;
}

/**
 * The HA sub-tab's header line: "4 cluster nodes on 2 sites · HA is on,
 * 2 checklist items missing". The count comes from the servers list when
 * given, else the HA view's nodes; without a view, the count only.
 */
export function haStatus(v?: Pick<HAView, 'enabled' | 'checklist' | 'nodes'> | null, nodes?: Pick<ServerView, 'kind' | 'site'>[]): string {
  const base = clusterCount(nodes ?? (v?.nodes || []).map((n) => ({ kind: 'cluster-node', site: n.site })));
  if (!v) return base;
  const missing = (v.checklist || []).filter((it) => !it.ok).length;
  return (
    base +
    (v.enabled ? ' · HA is on' : ' · HA is off') +
    (missing ? ', ' + missing + ' checklist item' + (missing === 1 ? '' : 's') + ' missing' : '')
  );
}
