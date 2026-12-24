/**
 * The Access page's pure model (web/access.js, web/ssh.js, web/myssh.js
 * ported): the sections and SSH sub-sections, host states in words,
 * the header status lines, a grant's rights in words, short fingerprints
 * and the old field helpers.
 */
import type { HostDeviceView, SSHGrantView, SSHHostView, SSHSettingsView } from '@portcullis/api';

export type Section = 'ssh' | 'vpn' | 'signins';
export type SSHSub = 'hosts' | 'hostgroups' | 'grants' | 'access' | 'certs';

export const SECTIONS: readonly (readonly [Section, string])[] = [
  ['ssh', 'SSH access'],
  ['vpn', 'VPN devices'],
  ['signins', 'Sign-in history'],
];

export const SSH_SUBS: readonly (readonly [SSHSub, string])[] = [
  ['hosts', 'Hosts'],
  ['hostgroups', 'Host groups'],
  ['grants', 'Grants'],
  ['access', 'Access preview'],
  ['certs', 'Certificates'],
];

/** ?section=: an unknown value is SSH access, as render() did. */
export function sectionOf(q: string | null | undefined): Section {
  return SECTIONS.find(([k]) => k === q)?.[0] ?? 'ssh';
}

/** ?sub=: an unknown value is Hosts. */
export function subOf(q: string | null | undefined): SSHSub {
  return SSH_SUBS.find(([k]) => k === q)?.[0] ?? 'hosts';
}

export type StateVariant = 'success' | 'danger' | 'warn' | 'secondary';
export interface StateWord {
  word: string;
  variant: StateVariant;
}

export const HOST_STATE: Readonly<Record<SSHHostView['state'], StateWord>> = {
  ready: { word: 'ok', variant: 'success' },
  problem: { word: 'problem', variant: 'danger' },
  stale: { word: 'stale', variant: 'warn' },
  'waiting for enrolment': { word: 'not enrolled', variant: 'warn' },
  removed: { word: 'removal pending', variant: 'secondary' },
  unmanaged: { word: 'unmanaged', variant: 'secondary' },
};

/** A host state in words; an unknown state shows its own text, neutral. */
export function hostState(state: string): StateWord {
  return Object.prototype.hasOwnProperty.call(HOST_STATE, state)
    ? HOST_STATE[state as SSHHostView['state']]
    : { word: String(state || ''), variant: 'secondary' };
}

/** Stale, a problem or not enrolled yet. */
export function needsAttention(h: Pick<SSHHostView, 'state'>): boolean {
  return h.state === 'stale' || h.state === 'problem' || h.state === 'waiting for enrolment';
}

/** The policy bundle: "14 / 14", "12 / 14 behind", "—" on an unmanaged host. */
export function bundleText(h: Pick<SSHHostView, 'managed' | 'state' | 'applied' | 'serial' | 'behind'>): string {
  if (!h.managed || h.state === 'unmanaged') return '—';
  return `${h.applied} / ${h.serial}` + (h.behind ? ' behind' : '');
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "SSH access is on · 6 hosts, 2 need attention · certificates last 8 h by default". */
export function sshHeaderStatus(settings: SSHSettingsView | undefined, hosts: SSHHostView[] | undefined): string {
  if (!settings) return '';
  if (!settings.enabled) return 'SSH access is off';
  const list = hosts || [];
  if (!list.length) return 'SSH access is on · no hosts yet';
  const att = list.filter(needsAttention).length;
  return (
    'SSH access is on · ' +
    plural(list.length, 'host', 'hosts') +
    (att ? ', ' + (att === 1 ? '1 needs attention' : `${att} need attention`) : '') +
    ` · certificates last ${settings.default_ttl_hours} h by default`
  );
}

/** A grant's account in words: {username} is "own account". */
export function ACCOUNT_WORDS(a: string): string {
  return a === '{username}' ? 'own account' : a;
}

/** "own account · sudo · 2 h", "root · 1 h · forwarding: agent", "… 8 h (default) …". */
export function grantRights(
  g: Pick<
    SSHGrantView,
    'accounts' | 'sudo' | 'ttl_hours' | 'effective_ttl_hours' | 'port_forwarding' | 'agent_forwarding'
  >
): string {
  const parts = [(g.accounts || []).map(ACCOUNT_WORDS).join(', ')];
  if (g.sudo === 'full') parts.push('sudo');
  parts.push(`${g.effective_ttl_hours} h` + (g.ttl_hours ? '' : ' (default)'));
  const fwd = [g.port_forwarding ? 'ports' : '', g.agent_forwarding ? 'agent' : ''].filter(Boolean);
  if (fwd.length) parts.push('forwarding: ' + fwd.join(', '));
  return parts.filter(Boolean).join(' · ');
}

/** The old words(): a field split on spaces and commas. */
export function words(s: string | null | undefined): string[] {
  return String(s || '')
    .split(/[\s,]+/)
    .map((x) => x.trim())
    .filter(Boolean);
}

/** "SHA256:Ke77…u3Ld": the first and last 4 characters after "SHA256:" (the full value goes in a title). */
export function shortFP(fp: string | null | undefined): string {
  const s = String(fp || '');
  const prefix = s.startsWith('SHA256:') ? 'SHA256:' : '';
  const rest = s.slice(prefix.length);
  return rest.length <= 9 ? s : `${prefix}${rest.slice(0, 4)}…${rest.slice(-4)}`;
}

export const USER_RE = /^[a-z0-9._-]{1,64}$/;

/** The old myssh.js check: the URL only when it is https, else ''. */
export function httpsURL(u: string | null | undefined): string {
  try {
    return new URL(String(u || '')).protocol === 'https:' ? String(u) : '';
  } catch {
    return '';
  }
}

/** "6 devices on 2 providers · 3 online now". */
export function vpnHeaderStatus(list: HostDeviceView[] | undefined): string {
  const l = list || [];
  if (!l.length) return 'No devices yet';
  const providers = new Set(l.map((d) => d.provider)).size;
  const online = l.filter((d) => d.online).length;
  return `${plural(l.length, 'device', 'devices')} on ${plural(providers, 'provider', 'providers')} · ${online} online now`;
}

/** A person's page on people.<domain> (people_url ends in a slash). */
export function personHref(session: { people_url: string }, u: string): string {
  return `${String(session.people_url || '').replace(/\/+$/, '')}/people/?name=${encodeURIComponent(u)}`;
}
