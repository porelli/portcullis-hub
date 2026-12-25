/**
 * Settings → Network's pure model (Plan 7b Task 5): the jump links, the
 * badge words of domain states, plan severities and DNSSEC states, the
 * main domain's server commands, the DS Copy line, the section's status
 * line and the certificate account switch's note.
 *
 * The domains service passes item status/severity/fix and dnssec.state
 * through unchecked, so every lookup here reads own keys only and maps an
 * unknown value to a neutral badge with its own text: never a throw.
 */
import type {
  CAARelaxed,
  DNSDS,
  DNSPlanCAA,
  DNSPlanDNSSEC,
  DNSPlanItem,
  DomainView,
  LocalNetNote,
  LocalNetworksView,
  VPNView,
} from '@portcullis/api';

export type Variant = 'success' | 'secondary' | 'warn' | 'danger';
export type BadgeWords = { word: string; variant: Variant };

const own = <T>(m: Record<string, T>, k: unknown): T | undefined =>
  typeof k === 'string' && Object.prototype.hasOwnProperty.call(m, k) ? m[k] : undefined;

/** The section's jump links, in card order. */
export const JUMP = [
  ['domains', 'Domains'],
  ['localnets', 'Local networks'],
  ['vpn', 'VPN'],
] as const satisfies readonly (readonly [string, string])[];

/** Domain states with their own words; any other state shows its raw text in warn (the old UI showed the raw state). */
export const DOMAIN_STATE: Record<string, BadgeWords> = { ready: { word: 'ready', variant: 'success' } };

export function domainState(state: string): BadgeWords {
  return own(DOMAIN_STATE, state) ?? { word: String(state ?? ''), variant: 'warn' };
}

/** A plan item's severity → its badge colour; the badge word is the item's status. */
export const SEVERITY: Record<DNSPlanItem['severity'], Variant> = {
  ok: 'success',
  info: 'secondary',
  warning: 'warn',
  problem: 'danger',
};

/** An unknown severity is neutral. */
export function severityVariant(severity: DNSPlanItem['severity']): Variant {
  return own(SEVERITY, severity) ?? 'secondary';
}

/** DNSSEC states → their badge colour. */
export const DNSSEC_STATE: Record<DNSPlanDNSSEC['state'], Variant> = {
  secure: 'success',
  unsigned: 'secondary',
  ds_missing: 'warn',
  unknown: 'warn',
  ds_mismatch: 'danger',
  bogus: 'danger',
};

/** The DNSSEC badge: '' (never checked) reads "not checked yet"; an unknown state is its own text, neutral. */
export function dnssecState(state: DNSPlanDNSSEC['state'] | ''): BadgeWords {
  if (!state) return { word: 'not checked yet', variant: 'secondary' };
  return { word: String(state), variant: own(DNSSEC_STATE, state) ?? 'secondary' };
}

/** A local-net note's severity as sent (R7: never assumed from its code); an unknown one fails closed to bad. */
export function noteSeverity(n: LocalNetNote): 'bad' | 'warn' {
  return n.severity === 'warn' ? 'warn' : 'bad';
}

/** The main domain's server command for a set: `--only mail` for the mail set. */
export function mainCommand(set: string): string {
  return set === 'mail' ? './portcullis dns setup --only mail' : './portcullis dns setup';
}

/** The main plan's fix for an item, as text; '' when the item is ok or has no fix. */
export function mainFix(item: Pick<DNSPlanItem, 'set' | 'status' | 'fix'>): string {
  if (item.status === 'ok' || item.fix === 'none') return '';
  return `On the server: ${mainCommand(item.set)}`;
}

/** The DS record's Copy text (the old one): "<key_tag> <algorithm> <digest_type> <digest>". */
export function dsLine(ds: DNSDS): string {
  return `${ds.key_tag} ${ds.algorithm} ${ds.digest_type} ${ds.digest}`;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The section's status line: "example.org and 2 added domains, 1 needs
 * attention · 4 local networks · VPN: apps mode, built-in VPN up". A part
 * whose read failed (undefined) is left out; undefined when every part is.
 * A domain needs attention when its state isn't ready (the server's
 * Settings attention rule).
 */
export function networkStatus(
  main: string,
  domains: DomainView[] | undefined,
  nets: LocalNetworksView | undefined,
  vpn: VPNView | undefined
): string | undefined {
  const parts: string[] = [];
  if (domains) {
    const added = domains.length ? count(domains.length, 'added domain', 'added domains') : 'no added domains';
    const n = domains.filter((d) => d.state !== 'ready').length;
    const head = main ? `${main} and ${added}` : added;
    parts.push(n ? `${head}, ${count(n, 'needs attention', 'need attention')}` : head);
  }
  if (nets) {
    const n = (nets.networks || []).length;
    parts.push(n ? count(n, 'local network', 'local networks') : 'no local networks');
  }
  if (vpn) {
    if (!vpn.wg?.up) parts.push('VPN: down');
    else parts.push(`VPN: ${vpn.mode} mode${vpn.builtin ? ', built-in VPN up' : ''}`);
  }
  return parts.length ? parts.join(' · ') : undefined;
}

/**
 * The certificate account switch's note (notes choice 8), or null when CAA
 * isn't relaxed. `lead` is the bold opening ('' for none); `text` follows
 * it. A null `until` reads "until the server's next check"; an unknown
 * cause uses the pin-removed words. `short` is useHubTime().short.
 */
export function relaxedWords(
  caa: Pick<DNSPlanCAA, 'issuer'> & { relaxed: CAARelaxed | null },
  short: (iso: string) => string
): { lead: string; text: string } | null {
  const r = caa.relaxed;
  if (!r) return null;
  const head = `CAA is relaxed to “${caa.issuer}, any account”`;
  const switching = r.cause === 'account_switch';
  const until = r.until
    ? `until the ${switching ? 'old answers' : "old pin's answers"} expire everywhere: earliest ${short(r.until)}.`
    : "until the server's next check.";
  if (!switching) return { lead: '', text: `${head} ${until}` };
  return {
    lead: 'Switching to the production CA account.',
    text: `${head} ${until} Then the next ./portcullis up pins the new account again. Nothing to do here.`,
  };
}
