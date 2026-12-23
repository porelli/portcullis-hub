/**
 * The Expert tab's env-override rows (contract §11.9, the old
 * renderEnvRows): per variable its default and where it comes from, your
 * value and its state, and why a row can't be overridden.
 *
 * A secret row's default stays masked ("set (hidden)" / "not set") and it
 * never carries a value: the server sends none, and envRows drops any it
 * would.
 */
import type { EnvView } from '@portcullis/api';

/** An added variable's name: the server's rule (internal/hub/envoverrides.go envOverrideNameRe). */
export const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;

/** The prefix of the Hub's own variables (never yours). */
export const HUB_PREFIX = 'PORTCULLIS_';

const ENV_NAME_RULE = ": names are A–Z, a–z, 0–9 and “_” (up to 128), and can't start with PORTCULLIS_.";

/** The refusal with the placeholder's name (what an empty name is told). */
export const ENV_NAME_MSG = 'MY_VARIABLE' + ENV_NAME_RULE;

/** The locked rows' words. */
export const HUB_LOCK = "set by the Hub — can't be overridden";
export const SETTING_LOCK = 'set by a setting — change it under Settings';
/** The words of SETTING_LOCK that link, and where to. */
export const SETTING_LINK_WORDS = 'change it under Settings';
export const SETTING_LINK = '?tab=settings';

export type EnvSource = 'template' | 'hub' | 'settings' | 'yours';

export interface EnvRow {
  name: string;
  /** The default as shown: undefined for one of yours; masked for a secret. */
  default?: string;
  source: EnvSource;
  /** The default is masked (a secret's variable). */
  secret: boolean;
  /** Your stored value (never on a secret row). */
  value?: string;
  state: 'default' | 'overridden' | 'added';
  locked?: { why: string; link?: string };
}

/** The source tags' words (the old ENV_SOURCE). */
export const SOURCE_LABEL: Record<EnvSource, string> = {
  template: 'template',
  hub: 'set by the Hub',
  settings: 'Settings',
  yours: 'yours',
};

const SOURCE: Record<string, EnvSource> = { template: 'template', hub: 'hub', option: 'settings', custom: 'yours' };

/** Why name can't be added, said with the typed name (null: it can). */
export function envNameRefusal(name: string): string | null {
  if (ENV_NAME_RE.test(name) && !name.startsWith(HUB_PREFIX)) return null;
  return name ? name + ENV_NAME_RULE : ENV_NAME_MSG;
}

export function envRows(v: EnvView): EnvRow[] {
  return (v.rows || []).map((r) => {
    // An unknown source fails closed: shown as the Hub's, never overridable.
    const known = Object.hasOwn(SOURCE, r.source);
    const source: EnvSource = known ? SOURCE[r.source]! : 'hub';
    const yours = source === 'yours';
    const row: EnvRow = {
      name: r.name,
      source,
      secret: !!r.secret,
      state: r.overridden ? (yours ? 'added' : 'overridden') : 'default',
    };
    if (r.secret) row.default = r.default ? 'set (hidden)' : 'not set';
    else if (!yours) row.default = r.default;
    if (r.overridden && !r.secret) row.value = r.value;
    if (r.hub_set || r.secret || !known) {
      row.locked = source === 'settings' && !r.secret ? { why: SETTING_LOCK, link: SETTING_LINK } : { why: HUB_LOCK };
    }
    return row;
  });
}

/** The line after a change (the old changeEnv's, in the mockup's words). */
export function envChangeText(name: string, kind: 'saved' | 'reset' | 'removed', restart: boolean): string {
  return name + ' ' + kind + (restart ? ' — the app restarts.' : ' — applies at the next start.');
}

/** A refused change's words (the old changeEnv's toast, now at its row). */
export function envRefusalText(name: string, reset: boolean, err: { status?: number; message?: string }): string {
  const busy = err.status === 409 && /is in progress/.test(err.message || '');
  return (reset ? 'Reset' : 'Override') + ' of ' + name + (busy ? ': the app is restarting — try again in a moment' : ' failed: ' + (err.message || 'Error'));
}
