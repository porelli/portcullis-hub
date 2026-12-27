/**
 * The AI tab's pure model (the old aiTabHtml / aiCompanionHtml /
 * aiProvidersSelHtml words; instance-tabs.html's AI and AI-unsupported
 * frames): a companion's facts and state, an activity row, a decision's
 * word, the restart note, and a model provider's reach.
 */
import type { AccessLine, CompanionView, InstanceAIView, InstanceView, ProviderView } from '@portcullis/api';

export type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'off';

/** A companion's status: its tone and sentence (the old AI_STATUS). */
export const AI_STATUS: Record<string, [Tone, string]> = {
  off: ['off', 'Off.'],
  on: ['ok', 'On: AI assistants of the people below can use it.'],
  failed: ['bad', 'Failed.'],
  revoking: [
    'warn',
    "Off, revoking: the app's AI credentials are owed a revocation (revoke_all) — at the app's next start, or after a template update (see the Doctor). " +
      "A template update's revocation must succeed before it can be switched on again.",
  ],
  revoke_pending: ['warn', "On, but kept off until the app's next start revokes its earlier AI credentials (revoke_all)."],
  unavailable: ['warn', 'On, but unavailable now:'],
};

/** How the companion knows who the person is (the mockup's app_token words, else the old AI_IDENTITY). */
export const AI_IDENTITY: Record<string, string> = {
  app_token: 'an app token per person, made by the Hub',
  identity_headers: 'the gate tells the app who the person is (identity headers)',
  app_oauth: "the app's own sign-in (the gate isn't in the path)",
};

/** The mode's words (the mockup's select). */
export const AI_MODE_LABEL: Record<string, string> = {
  read_write: 'Read and write, with confirmations',
  read_only: 'Read only',
};

/** The source badge's word and sentence (the old pill and its tooltip, on the page). */
export function sourceBadge(c: Pick<CompanionView, 'upstream'>): { word: string; sentence: string; tone: Tone } {
  return c.upstream === 'official'
    ? { word: 'official', sentence: "The app's or its upstream's own MCP server.", tone: 'info' }
    : { word: 'community', sentence: 'A community MCP server, vetted for this template.', tone: 'warn' };
}

/** The companion's state: the status word, its tone and sentence (with why it is unavailable). */
export function companionState(
  c: Pick<CompanionView, 'status'>,
  v: Pick<InstanceAIView, 'master_off' | 'refused'>
): { word: string; tone: Tone; sentence: string } {
  const [tone, text] = AI_STATUS[c.status] || (['off', ''] as [Tone, string]);
  let sentence = text;
  if (c.status === 'unavailable') sentence += ' ' + (v.master_off ? 'AI support is off on this Portcullis.' : v.refused);
  return { word: c.status, tone, sentence: sentence.trim() };
}

export interface Fact {
  label: string;
  /** The words (absent when the fact is only codes). */
  text?: string;
  /** Shown as <Mono>: the URL, the tools. */
  codes?: string[];
  /** A link after the words (the server's source). */
  source?: string;
}

/**
 * A companion's facts, in the mockup's order: MCP URL, Server, Identity,
 * People, Credentials ("3 active, 1 being revoked"; app tokens only),
 * Asks to confirm, Never allowed (each only when it has something).
 */
export function companionFacts(c: CompanionView): Fact[] {
  const out: Fact[] = [];
  if (c.url) out.push({ label: 'MCP URL', codes: [c.url] });
  out.push({
    label: 'Server',
    text: c.kind === 'builtin' ? 'built into the app' : 'a companion container',
    source: safeHttps(c.source) ? c.source : undefined,
  });
  out.push({ label: 'Identity', text: AI_IDENTITY[c.identity_mode] || c.identity_mode });
  out.push({ label: 'People', text: c.population + " (the app's settings population: who can use it with AI)" });
  if (c.identity_mode === 'app_token') {
    out.push({ label: 'Credentials', text: c.credentials + ' active' + (c.revoking ? ', ' + c.revoking + ' being revoked' : '') });
  }
  if ((c.confirm || []).length) out.push({ label: 'Asks to confirm', codes: c.confirm });
  if ((c.never || []).length) out.push({ label: 'Never allowed', codes: c.never });
  return out;
}

/** An https link the page may follow (the old aiLink's check); anything else is shown as text. */
export function safeHttps(url: string | undefined | null): boolean {
  return /^https:\/\/[^\s"'<>]+$/.test(String(url || ''));
}

export interface ActivityRow {
  time: string;
  person: string;
  client: string;
  what: string;
  /** The companion and the way in, under What. */
  via: string;
  decision: string;
  /** The line's after (§15.8): 'allow' on a deny:write_timeout whose answer was cut off. */
  after?: string;
}

/** A deny:write_timeout after its request's allow (the line's after = 'allow'): not a refusal. */
export const CUT_OFF_WORDS = 'answer cut off: the client stopped reading';

/** d and after are the write timeout that followed the request's allow. */
export function cutOff(d: string, after: string | undefined): boolean {
  return d === 'deny:write_timeout' && after === 'allow';
}

/** An access-log line as the table shows it: no person or client still has its words (Review Focus 4). */
export function activityRow(e: AccessLine): ActivityRow {
  return {
    time: e.time,
    person: e.user || '(no valid token)',
    client: e.client || 'unknown',
    what: e.tool ? e.instance + '__' + e.tool : e.method,
    via: [e.companion, e.via].filter(Boolean).join(' · '),
    decision: e.decision,
    after: e.after,
  };
}

/** A decision as a word badge, never colour alone (the old PortcullisAI.decision); after: the line's after. */
export function decisionWord(d: string, after?: string): { word: string; tone: Tone } {
  d = String(d || '');
  if (cutOff(d, after)) return { word: CUT_OFF_WORDS, tone: 'warn' };
  if (d === 'allow') return { word: '✓ allowed', tone: 'ok' };
  if (d === 'rate_limited') return { word: 'rate limited', tone: 'warn' };
  if (d.startsWith('confirm:')) return { word: '⏸ waiting for confirmation', tone: 'info' };
  if (d.startsWith('deny:')) return { word: '✗ denied: ' + d.slice(5), tone: 'bad' };
  return { word: d || 'unknown', tone: 'off' };
}

/** The switches are greyed out (master off, or refused): why, else ''. */
export function greyedReason(v: Pick<InstanceAIView, 'master_off' | 'refused'>): string {
  if (v.master_off) return 'AI support is off on this Portcullis (Settings → AI).';
  if (v.refused) return "AI support can't be switched on: " + v.refused;
  return '';
}

/** The instance is running (the old aiInstanceEnabled): saving then restarts it. */
export const isRunning = (inst: Pick<InstanceView, 'state'>) => inst.state === 'enabled';

/**
 * The drawn note while the app is running and the switches work: "(its
 * router labels change)" only when a companion goes through the gate
 * (app_oauth companions add no router). null otherwise.
 */
export function restartWarning(
  inst: Pick<InstanceView, 'state'>,
  v: Pick<InstanceAIView, 'master_off' | 'refused' | 'companions'>
): string | null {
  if (!isRunning(inst) || greyedReason(v)) return null;
  const routed = (v.companions || []).some((c) => c.identity_mode !== 'app_oauth');
  return (
    'The app is running: switching AI support on or off, or changing its mode, restarts it' +
    (routed ? ' (its router labels change)' : '') +
    '.'
  );
}

/** A model provider kind's name (the mockup's short words). */
export const AI_KIND_LABEL: Record<string, string> = {
  litellm: 'LiteLLM (installed here)',
  openai_compatible: 'OpenAI-compatible',
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  google: 'Google',
  bedrock: 'Amazon Bedrock',
  azure_openai: 'Azure OpenAI',
};

/** Where a kind's requests go without a base URL. */
function defaultHost(p: ProviderView): string {
  switch (p.kind) {
    case 'anthropic':
      return 'api.anthropic.com';
    case 'openai':
      return 'api.openai.com';
    case 'google':
      return 'generativelanguage.googleapis.com';
    case 'bedrock':
      return p.region ? 'bedrock-runtime.' + p.region + '.amazonaws.com' : '';
    case 'azure_openai':
      return p.instance_name && !p.instance_name.includes('/') ? p.instance_name + '.openai.azure.com' : '';
  }
  return '';
}

function hostOf(url: string | undefined): string {
  if (!url) return '';
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

/** A host on the local network: no dot, a local suffix, or a private, loopback or link-local IP. */
export function isLocalHost(h: string): boolean {
  h = h.toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return false;
  if (!h.includes('.') && !h.includes(':')) return true;
  if (/\.(lan|local|internal|home\.arpa|localdomain)$/.test(h) || h === 'localhost') return true;
  const m = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(h);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  return /^(::1|f[cd][0-9a-f]{2}:|fe80:)/.test(h);
}

/**
 * Where a provider's requests go (the mockup's line): "Requests go to
 * <host> (your network)." or "Requests leave your network for <host>.";
 * a LiteLLM installed here is on the network but forwards to its own
 * providers (said so). An unknown host counts as remote. Without a host, the
 * old aiEgress sentence.
 */
export function providerReach(p: ProviderView): string {
  // LiteLLM runs here, but it is a proxy: say where it sends them on.
  if (p.kind === 'litellm' && p.instance) {
    return 'Requests go to ' + p.instance + ' (your network), which forwards them to the providers configured in it.';
  }
  const host = hostOf(p.base_url) || defaultHost(p);
  if (!host) return 'What people send on the AI page, and what their apps return to it, goes to ' + (p.label || p.name) + '.';
  return isLocalHost(host) ? 'Requests go to ' + host + ' (your network).' : 'Requests leave your network for ' + host + '.';
}

/** The providers an AI page can select (a kind it supports), and the selected ones no longer offered. */
export function providerChoices(
  v: Pick<InstanceAIView, 'provider_kinds' | 'providers'>,
  all: ProviderView[]
): { usable: ProviderView[]; gone: string[] } {
  const kinds = v.provider_kinds || {};
  const usable = all.filter((p) => Object.prototype.hasOwnProperty.call(kinds, p.kind));
  const gone = (v.providers || []).filter((n) => !usable.some((p) => p.name === n));
  return { usable, gone };
}
