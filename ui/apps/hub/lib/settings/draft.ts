/**
 * The Settings tab's draft, ported from the frozen web/settings.js state
 * block (newState, body, changed*, accessParts / accessChanges) and its
 * save-bar words (effectText, changesText).
 *
 * The draft holds what the admin edits: instance values (null = the
 * template default), per-person defaults and resolve rules, per-group
 * rows (d.groups holds the rows of person-scope and group-scope options
 * alike), records, secret edits, ports, and the sign-in / public parts
 * as the old form's controls held them. base keeps the saved forms to
 * tell what changed. body(d) is the old body(st), byte for byte: only
 * what changed, in the same key order.
 *
 * Every change returns a new Draft; the one given is never changed.
 *
 * A typed secret lives only in d.secrets (SecretEdit.value) while its
 * field is open: Discard rebuilds the draft from the panel and a save
 * drops d.secrets at once, so it's gone; it is never put into the panel, a
 * URL or storage.
 */
import type { InstanceSignIn, OptionView, PersonChange, Preview, SettingsBody, SettingsPanel } from '@portcullis/api';
import { type GroupRow, rowsBody, rowsFrom } from './groups';
import { changedRecordKeys, recordsBody, recordsFrom, type RecordsDraft } from './records';
import { NO_RESTART_TEXT, canonical, jsonEq, plural, scopeOf } from './values';

export type SecretEdit = { mode: 'keep' | 'replace' | 'generate' | 'clear'; value?: string };
/** A person-scope option's default and resolve rule ('' = the template's); its rows are d.groups[key]. */
export type PersonDraft = { default: unknown; resolve: string };
/** The public exceptions' controls (mode, tokens and newText only when listed shares are possible). */
export type PubDraft = { useDefault: boolean; on: boolean; mode?: string; tokens?: string[]; newText?: string };
/** The sign-in mode ("gateway" | "native", only with a sign-in block) and the public exceptions. */
export type AccessDraft = { signIn?: string; pub?: PubDraft };

type PubPart = { public_access: boolean | 'default'; public_mode?: string; public_tokens?: string[] };
type AccessParts = { sign_in?: string; sign_in_template?: string; pub?: PubPart };

export type Draft = {
  panel: SettingsPanel;
  /** The instance id, named where the panel has no name. */
  id?: string;
  values: Record<string, unknown>;
  secrets: Record<string, SecretEdit>;
  groups: Record<string, GroupRow[]>;
  person: Record<string, PersonDraft>;
  records: Record<string, RecordsDraft>;
  ports: Record<string, string>;
  access: AccessDraft;
  /** The sign-in template pick ("" = the default); undefined when no pick is shown. */
  signinTemplate?: string;
  base: {
    values: Record<string, unknown>;
    ports: string;
    person: Record<string, string>;
    groups: Record<string, string>;
    access: AccessParts;
  };
};

/** Whether the panel shows the sign-in template pick (signin.js instanceHtml). */
function pickShown(p: SettingsPanel, signin: InstanceSignIn | undefined): boolean {
  return p.method !== 'mtls' && !!signin && !!signin.takes_template;
}

function personBody(p: PersonDraft, rows: GroupRow[]): PersonChange {
  const out: PersonChange = { default: p.default, rows: rowsBody(rows) };
  if (p.resolve) out.resolve = p.resolve;
  return out;
}

/** The public block's part of the body, as index.html's collectPublic read the form. */
function pubPart(pub: PubDraft): PubPart {
  const out: PubPart = { public_access: pub.useDefault ? 'default' : !!pub.on };
  if (pub.mode !== undefined) out.public_mode = pub.mode;
  if (pub.tokens !== undefined) {
    const toks = pub.tokens.slice();
    for (const line of (pub.newText || '').split('\n')) if (line.trim()) toks.push(line.trim());
    out.public_tokens = toks;
  }
  return out;
}

function accessParts(access: AccessDraft, signinTemplate: string | undefined): AccessParts {
  const out: AccessParts = {};
  if (access.signIn !== undefined) out.sign_in = access.signIn;
  if (signinTemplate !== undefined) out.sign_in_template = signinTemplate;
  if (access.pub) out.pub = pubPart(access.pub);
  return out;
}

/** The draft of panel p (signin: GET …/signin, undefined when it failed). */
export function initDraft(p: SettingsPanel, signin?: InstanceSignIn, id?: string): Draft {
  const values: Record<string, unknown> = {};
  const groups: Record<string, GroupRow[]> = {};
  const person: Record<string, PersonDraft> = {};
  const records: Record<string, RecordsDraft> = {};
  for (const o of p.options || []) {
    if (o.type === 'verified_email') continue; // set by the Hub: no admin value
    if (o.type === 'records') {
      records[o.key] = recordsFrom(o, (p.records || {})[o.key]);
      continue;
    }
    const sc = scopeOf(o);
    if (sc === 'instance' && o.type !== 'secret') {
      values[o.key] = o.key in (p.instance || {}) ? p.instance[o.key] : null;
    } else if (sc === 'person') {
      const ps = (p.person || {})[o.key];
      person[o.key] = ps ? { default: ps.default, resolve: ps.resolve || '' } : { default: canonical(o, o.default), resolve: '' };
      groups[o.key] = rowsFrom(ps ? ps.rows : []);
    } else if (sc === 'group') {
      groups[o.key] = rowsFrom((p.groups || {})[o.key]);
    }
  }
  const access: AccessDraft = {};
  if (p.sign_in) access.signIn = p.sign_in.mode === 'native' ? 'native' : 'gateway';
  const pa = p.public_access;
  if (pa) {
    access.pub = { useDefault: !pa.explicit, on: !!pa.enabled };
    if (pa.listed_possible) {
      access.pub.mode = pa.mode === 'listed' ? 'listed' : 'all';
      access.pub.tokens = (pa.tokens || []).slice();
      access.pub.newText = '';
    }
  }
  const signinTemplate = pickShown(p, signin) ? p.sign_in_template || '' : undefined;
  const ports = { ...(p.ports || {}) };
  const d: Draft = {
    panel: p,
    id,
    values,
    secrets: {},
    groups,
    person,
    records,
    ports,
    access,
    signinTemplate,
    base: { values: JSON.parse(JSON.stringify(values)), ports: JSON.stringify(ports), person: {}, groups: {}, access: {} },
  };
  for (const k in person) d.base.person[k] = JSON.stringify(personBody(person[k]!, groups[k]!));
  for (const k in groups) if (!(k in person)) d.base.groups[k] = JSON.stringify(rowsBody(groups[k]!));
  d.base.access = accessParts(access, signinTemplate);
  return d;
}

const optionOf = (d: Draft, key: string): OptionView | undefined => d.panel.options.find((o) => o.key === key);

function changedValueKeys(d: Draft): string[] {
  return Object.keys(d.values).filter((k) => !jsonEq(d.values[k], d.base.values[k]));
}
function changedPersonKeys(d: Draft): string[] {
  return Object.keys(d.person).filter((k) => JSON.stringify(personBody(d.person[k]!, d.groups[k] || [])) !== d.base.person[k]);
}
function changedGroupKeys(d: Draft): string[] {
  return Object.keys(d.base.groups).filter((k) => JSON.stringify(rowsBody(d.groups[k] || [])) !== d.base.groups[k]);
}
/** The secret edits a save sends, in the old shapes ({value} | {generate} | {clear}). */
function secretChanges(d: Draft): Record<string, { value?: string; generate?: boolean; clear?: boolean }> {
  const out: Record<string, { value?: string; generate?: boolean; clear?: boolean }> = {};
  for (const [k, s] of Object.entries(d.secrets)) {
    if (s.mode === 'replace' && s.value) out[k] = { value: s.value };
    else if (s.mode === 'generate') out[k] = { generate: true };
    else if (s.mode === 'clear') out[k] = { clear: true };
  }
  return out;
}

function accessChanges(d: Draft): AccessParts {
  const now = accessParts(d.access, d.signinTemplate);
  const base = d.base.access;
  const out: AccessParts = {};
  if (now.sign_in !== undefined && now.sign_in !== base.sign_in) out.sign_in = now.sign_in;
  // signin.js pickBody: unchanged is nothing, else the pick ("" = the default).
  if (now.sign_in_template !== undefined && now.sign_in_template !== (base.sign_in_template || '')) {
    out.sign_in_template = now.sign_in_template;
  }
  if (now.pub && !jsonEq(now.pub, base.pub)) out.pub = now.pub;
  return out;
}

/** The draft as a PUT / preview body: only what changed (the old body(st), byte for byte). */
export function body(d: Draft): SettingsBody {
  const b: SettingsBody = {};
  const vk = changedValueKeys(d);
  if (vk.length) {
    b.values = {};
    for (const k of vk) {
      b.values[k] = d.values[k];
      // Instance group values are id-bound: each name keeps the id the
      // panel showed (a stale one is a 409); added names go without.
      const o = optionOf(d, k);
      const shown = (d.panel.instance_group_ids || {})[k];
      if (o && (o.type === 'group' || o.type === 'groups') && shown && d.values[k] !== null) {
        const v = d.values[k];
        const names = Array.isArray(v) ? v : [v];
        const ids: Record<string, number> = {};
        for (const n of names) if (typeof n === 'string' && Object.prototype.hasOwnProperty.call(shown, n)) ids[n] = shown[n]!;
        if (Object.keys(ids).length) {
          b.value_group_ids = b.value_group_ids || {};
          b.value_group_ids[k] = ids;
        }
      }
    }
  }
  const pk = changedPersonKeys(d);
  if (pk.length) {
    b.person = {};
    for (const k of pk) b.person[k] = personBody(d.person[k]!, d.groups[k] || []);
  }
  const gk = changedGroupKeys(d);
  if (gk.length) {
    b.groups = {};
    for (const k of gk) b.groups[k] = rowsBody(d.groups[k] || []);
  }
  const rb = recordsBody(d);
  if (rb) b.records = rb;
  const sc = secretChanges(d);
  if (Object.keys(sc).length) b.secrets = sc;
  if (JSON.stringify(d.ports) !== d.base.ports) b.ports = { ...d.ports };
  const a = accessChanges(d);
  if (a.sign_in) b.sign_in = a.sign_in;
  if (a.sign_in_template !== undefined) b.sign_in_template = a.sign_in_template;
  if (a.pub) {
    b.public_access = a.pub.public_access;
    if (a.pub.public_mode !== undefined) b.public_mode = a.pub.public_mode;
    if (a.pub.public_tokens !== undefined) b.public_tokens = a.pub.public_tokens;
  }
  return b;
}

/**
 * body(d) as the preview's key (a preview answers the body it was asked
 * for), a typed secret's text left out: the key is kept in state, and
 * what saving does doesn't depend on the text.
 */
export function bodyKey(d: Draft): string {
  const b = body(d);
  if (b.secrets) {
    const s: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(b.secrets)) s[k] = 'value' in v ? { value: true } : v;
    return JSON.stringify({ ...b, secrets: s });
  }
  return JSON.stringify(b);
}

/** Whether the draft has anything to save. */
export const isDirty = (d: Draft): boolean => Object.keys(body(d)).length > 0;

/** The options the draft changed, for the effect wording. */
export function changedOptions(d: Draft): OptionView[] {
  return [
    ...changedValueKeys(d),
    ...changedPersonKeys(d),
    ...changedGroupKeys(d),
    ...changedRecordKeys(d),
    ...Object.keys(secretChanges(d)),
  ]
    .map((k) => optionOf(d, k))
    .filter((o): o is OptionView => !!o);
}

/**
 * What saving does ("Saving reloads Samba · Home"), the old effectText.
 * preview: the preview of body(d) (bodyKey); none (or one for another
 * body) is "Checking what saving does…".
 */
export function effectText(d: Draft, preview?: Preview | null): string {
  const b = body(d);
  const name = d.panel.name || d.id || '';
  const enabled = !!d.panel.enabled;
  const opts = changedOptions(d);
  const hasOptions = opts.length > 0 || 'ports' in b;
  const access = 'sign_in' in b || 'sign_in_template' in b || 'public_access' in b;
  let base = '';
  if (hasOptions) {
    const eff = preview ? preview.effect : '';
    if (!eff) base = 'Checking what saving does…';
    else if (eff === 'restart' || eff === 'reload') {
      base = enabled
        ? 'Saving ' + (eff === 'restart' ? 'restarts ' : 'reloads ') + name
        : name + ' is not running: the change applies when it starts';
    } else {
      const texts = [...new Set(opts.map((o) => NO_RESTART_TEXT[o.applies || ''] || '').filter(Boolean))];
      base = texts.length ? texts.join(' · ') : enabled ? 'No restart needed' : 'Saved for the next start';
    }
  }
  if (access) {
    const t = enabled
      ? 'the sign-in/access change restarts ' + name
      : 'the sign-in/access change applies when ' + name + ' starts';
    base = base ? base + ' and ' + t : t.charAt(0).toUpperCase() + t.slice(1);
  }
  return base;
}

/** Who gets a new value ("Changes: 2 people get a new value"), the old changesText; '' without a preview. */
export function changesText(d: Draft, preview?: Preview | null): string {
  if (!preview) return '';
  const parts: { label: string; n: number }[] = [];
  for (const k of changedPersonKeys(d)) {
    const op = (preview.options || {})[k];
    if (op) parts.push({ label: optionOf(d, k)?.label || k, n: op.changes || 0 });
  }
  if (!parts.length) return '';
  const one = (p: { n: number }) => plural(p.n, 'person gets', 'people get') + ' a new value';
  // One option: named, as the mockup draws it ("Quota: 2 people get a new value").
  if (parts.length === 1) return parts[0]!.label + ': ' + one(parts[0]!);
  return 'Changes: ' + parts.map((p) => p.label + ': ' + one(p)).join('; ');
}

// ── edits ──────────────────────────────────────────────────────────────

/** An instance option's value (null = the template default). */
export function setValue(d: Draft, key: string, value: unknown): Draft {
  if (!(key in d.values)) return d;
  return { ...d, values: { ...d.values, [key]: value } };
}

/** A person-scope option's default ("Everyone else with access"). */
export function setPersonDefault(d: Draft, key: string, value: unknown): Draft {
  const p = d.person[key];
  return p ? { ...d, person: { ...d.person, [key]: { ...p, default: value } } } : d;
}

/** A person-scope option's resolve rule ('' = the template's). */
export function setResolve(d: Draft, key: string, resolve: string): Draft {
  const p = d.person[key];
  return p ? { ...d, person: { ...d.person, [key]: { ...p, resolve } } } : d;
}

/** A person- or group-scope option's rows. */
export function setRows(d: Draft, key: string, rows: GroupRow[]): Draft {
  return key in d.groups ? { ...d, groups: { ...d.groups, [key]: rows } } : d;
}

/** A secret option's edit; keep drops it (nothing is sent). */
export function setSecret(d: Draft, key: string, edit: SecretEdit): Draft {
  const secrets = { ...d.secrets };
  if (edit.mode === 'keep') delete secrets[key];
  else secrets[key] = edit.mode === 'replace' ? { mode: 'replace', value: edit.value || '' } : { mode: edit.mode };
  return { ...d, secrets };
}

/** A port field's value (a host port KEY or its bind address KEY_BIND), trimmed. */
export function setPort(d: Draft, key: string, value: string): Draft {
  return { ...d, ports: { ...d.ports, [key]: value.trim() } };
}

/** A port back to its definition (host port and bind). */
export function resetPort(d: Draft, key: string): Draft {
  const def = (d.panel.port_definitions || []).find((p) => p.key === key);
  if (!def) return d;
  return { ...d, ports: { ...d.ports, [key]: def.default ? String(def.default) : '', [key + '_BIND']: def.bind || '0.0.0.0' } };
}

/** The sign-in mode ("gateway" | "native"); only with a sign-in block. */
export function setSignIn(d: Draft, mode: string): Draft {
  return d.access.signIn === undefined ? d : { ...d, access: { ...d.access, signIn: mode } };
}

/** The public exceptions' controls; only with a public block. */
export function setPublic(d: Draft, patch: Partial<PubDraft>): Draft {
  const pub = d.access.pub;
  if (!pub) return d;
  const next: PubDraft = { ...pub };
  if (patch.useDefault !== undefined) next.useDefault = patch.useDefault;
  if (patch.on !== undefined) next.on = patch.on;
  // Listed-share controls exist only when listed shares are possible.
  if (pub.tokens !== undefined) {
    if (patch.mode !== undefined) next.mode = patch.mode;
    if (patch.tokens !== undefined) next.tokens = patch.tokens.slice();
    if (patch.newText !== undefined) next.newText = patch.newText;
  }
  return { ...d, access: { ...d.access, pub: next } };
}

/** The sign-in template pick ("" = the default); only while the pick is shown. */
export function setSigninTemplate(d: Draft, value: string): Draft {
  return d.signinTemplate === undefined ? d : { ...d, signinTemplate: value };
}

/** A new row's value: the person default, else the type's empty value or the template default. */
export function newRowValue(d: Draft, o: OptionView): unknown {
  const p = d.person[o.key];
  if (p) return JSON.parse(JSON.stringify(p.default ?? null));
  switch (o.type) {
    case 'bool':
      return false;
    case 'list':
    case 'multi_enum':
    case 'groups':
    case 'users':
      return [];
    case 'enum':
      return (o.options || [])[0] ? o.options![0]!.value : '';
    default:
      return canonical(o, o.default);
  }
}
