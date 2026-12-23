/**
 * Bypass badges' words (contract §11.7 "bypass"): what an instance skips
 * of Portcullis's normal protection, from the Hub's own router model
 * (inst.bypass). The old UI's words, verbatim; display only.
 */
import type { Bypass, BypassPath } from '@portcullis/api';

export const TIER_WORDS: Record<string, string> = {
  'protected@file': 'protected — a YubiKey certificate required',
  'protected-any@file': 'protected-any — a certificate required',
  default: 'default — a certificate if the browser has one',
  'public@file': 'public — no certificate asked',
};

export function tierWords(t: string | undefined): string {
  return (t && TIER_WORDS[t]) || t || 'unknown';
}

export function bypassPathText(p: BypassPath): string {
  if (p.match === 'exact') return p.path;
  const base = p.path.replace(/\/+$/, '');
  return base + '/…' + (p.match === 'static' ? ' (static files)' : '');
}

/** A badge's plain words. */
export function bypassLabel(b: Bypass): string {
  const where = b.vpn_only ? 'Open on the VPN' : 'Open to the internet';
  const paths = b.paths || [];
  const first = paths[0];
  const more = paths.length > 1 ? ' +' + (paths.length - 1) : '';
  switch (b.kind) {
    case 'open_host':
      return where + ': whole host';
    case 'open_router':
      return where + ': ' + (first ? bypassPathText(first) + more : b.rule ? 'router ' + b.router : 'whole host');
    case 'public_paths':
      return (paths.length > 1 ? 'Public paths: ' : 'Public path: ') + (first ? bypassPathText(first) + more : 'none');
    case 'weak_tls':
      return 'No certificate asked: public TLS';
  }
  return String(b.kind);
}

export interface BypassDetails {
  /** "Host" or "Hosts", the old details' term. */
  hostLabel: 'Host' | 'Hosts';
  host: string;
  /** Each path's words; else the rule ("rule <rule>") or "the whole host". */
  paths: string[];
  router?: string;
  tier: string;
  why: string;
  note?: string;
}

/** A badge's details (the old bypassDetailsHtml's words, without the HTML). */
export function bypassDetails(b: Bypass): BypassDetails {
  const hosts = b.hosts || [];
  const paths = b.paths || [];
  const d: BypassDetails = {
    hostLabel: hosts.length > 1 ? 'Hosts' : 'Host',
    host: hosts.length ? hosts.join(', ') : 'none yet',
    paths: paths.length ? paths.map(bypassPathText) : [b.rule ? 'rule ' + b.rule : 'the whole host'],
    tier: tierWords(b.tier),
    why: b.reason || '',
  };
  if (b.router) d.router = b.router;
  if (b.note) d.note = b.note;
  return d;
}
