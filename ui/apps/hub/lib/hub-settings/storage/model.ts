/**
 * Settings → Storage, the pure model (contract §14): web/folders.js's
 * slug, ID_RE, the hints, md() (planText), opResultHtml (opResult),
 * openAssign's merge (mergeUses) and the subfolder clean-up, with the
 * mockup's words where it draws them (gen/storage.py). Server text is
 * text: planText splits `code` and *em* into nodes and never makes markup.
 */
import type { FolderUse, FolderUseView, FolderView, OpRecord, ServerView } from '@portcullis/api';

/** A folder id: a lowercase letter, then letters, digits and dashes, at most 31. */
export const ID_RE = /^[a-z][a-z0-9-]{0,30}$/;

/** The old slug: lowercase, non-alphanumerics to "-", leading non-letters dropped, at most 31. */
export function slug(name: string): string {
  let s = String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  s = s.replace(/^[^a-z]+/, '');
  return s.slice(0, 31).replace(/-+$/, '');
}

/** A text node, inline code (<Mono>) or emphasis. */
export type TextNode = string | { code: string } | { em: string };

export const ID_HINT = 'Lowercase letters, digits and dashes; it never changes.';
/** The advanced gid's hint (the mockup's words; the "allocated if empty" part is GID_PLACEHOLDER). */
export const GID_HINT =
  'At least 1000, not 65534, outside 60000–60999. Anything mounted with that gid becomes reachable by this folder’s apps.';
export const GID_PLACEHOLDER = '60000–60999 is allocated if empty';
/** The old save refusal for an id ID_RE rejects. */
export const ID_REFUSAL = 'The id must start with a letter and use lowercase letters, digits and dashes (at most 31).';
export const NO_USES_TEXT =
  "No app uses this folder yet. To use it, open an app's Settings and choose this folder in one of its folder settings.";

/** "Create <path> on the host (an empty directory, nothing else changes)?" */
export function CREATE_ASK(path: string): TextNode[] {
  return ['Create ', { code: path }, ' on the host (an empty directory, nothing else changes)?'];
}

export interface UseWords {
  instance: string;
  /** The option's label, else its key. */
  setting: string;
  /** Left out for the folder itself. */
  subpath?: string;
  access: 'read-only' | 'read/write';
}

/**
 * One use in words: "<instance> → <label or key> [<subpath>] (read-only |
 * read/write)". Not a React hook despite the name the plan gives it: call
 * folderUseWords inside loops and callbacks (the hooks lint goes by name).
 */
export function folderUseWords(u: FolderUseView): UseWords {
  const w: UseWords = { instance: u.instance, setting: u.label || u.key, access: u.read_only ? 'read-only' : 'read/write' };
  if (u.subpath) w.subpath = u.subpath;
  return w;
}
/** The plan's name for folderUseWords. */
export const useWords = folderUseWords;

/** The folder's server: "primary" for "", else that server's name, else its id. */
export function serverName(f: Pick<FolderView, 'server'>, servers: readonly Pick<ServerView, 'id' | 'name'>[] | undefined): string {
  if (!f.server) return 'primary';
  const s = (servers || []).find((x) => x.id === f.server);
  return (s && s.name) || f.server;
}

export type Tone = 'success' | 'danger' | 'warn' | 'info' | 'neutral';
export interface WordBadge {
  word: string;
  tone: Tone;
}

/** An op's word in a badge: folder_assign is "apply", folder_undo "undo", any other its name. */
export function opWord(op: string): string {
  return op === 'folder_assign' ? 'apply' : op === 'folder_undo' ? 'undo' : op;
}

export interface LastCheck {
  /** short(last_check.at) ("22 Dec, 04:10"), or "never". */
  when: string;
  /** The one to show beside when: the last op's, else "partial". */
  badge?: WordBadge;
  /** Every badge in the old order: partial, then the op's. */
  badges: WordBadge[];
  /** A failed op's error, shown under the badge as text (never a title). */
  error?: string;
}

/** The Last check cell: the scan's time and the last op's result in words. */
export function lastCheck(f: Pick<FolderView, 'last_check' | 'last_op'>, short: (iso: string) => string): LastCheck {
  const lc = f.last_check;
  const op = f.last_op;
  const out: LastCheck = { when: lc && lc.at ? short(lc.at) : 'never', badges: [] };
  if (lc && lc.partial) out.badges.push({ word: 'partial', tone: 'warn' });
  let opBadge: WordBadge | undefined;
  if (op) {
    const w = opWord(op.op);
    if (op.running) opBadge = { word: w + ' running', tone: 'info' };
    else if (op.ok === true) opBadge = { word: w + ' ok', tone: 'success' };
    else {
      opBadge = { word: w + ' failed', tone: 'danger' };
      if (op.error) out.error = op.error;
    }
    out.badges.push(opBadge);
  }
  out.badge = opBadge || out.badges[0];
  if (!out.badge) delete out.badge;
  return out;
}

/** A plan use's change in words; an unknown change is its own word, neutral. */
export const CHANGE_WORDS: Record<'add' | 'remove' | 'keep', string> = { add: 'added', remove: 'removed', keep: 'kept' };
export const CHANGE_TONES: Record<'add' | 'remove' | 'keep', Tone> = { add: 'success', remove: 'danger', keep: 'neutral' };
export function changeBadge(change: string): WordBadge {
  return Object.prototype.hasOwnProperty.call(CHANGE_WORDS, change)
    ? { word: CHANGE_WORDS[change as 'add'], tone: CHANGE_TONES[change as 'add'] }
    : { word: change, tone: 'neutral' };
}

const CODE_RE = /`([^`]+)`/g;
const EM_RE = /\*([^*\s][^*]*)\*/g;

function split(text: string, re: RegExp, wrap: (s: string) => void, rest: (s: string) => void) {
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) rest(text.slice(last, m.index));
    wrap(m[1]!);
    last = m.index + m[0].length;
  }
  if (last < text.length) rest(text.slice(last));
}

/**
 * The old md() as nodes: `x` → {code}, *x* → {em} (the old regexes; code
 * spans first, so a `*.example.org` stays literal). Everything else is a
 * string: "<b>" stays the four characters it is.
 */
export function planText(s: string): TextNode[] {
  const out: TextNode[] = [];
  split(
    s || '',
    CODE_RE,
    (code) => out.push({ code }),
    (t) =>
      split(
        t,
        EM_RE,
        (em) => out.push({ em }),
        (p) => out.push(p)
      )
  );
  return out;
}

/** A count from the result's strings: "1284" → "1,284"; anything else as it is. */
function count(v: string | undefined, dflt = '0'): string {
  const s = v === undefined || v === '' ? dflt : v;
  return /^\d+$/.test(s) ? Number(s).toLocaleString('en-US') : s;
}
const uses = (n: string) => (n === '1' ? '1 use' : count(n) + ' uses');

export interface OpResult {
  ok: boolean;
  /** The ok line, or a failure's snapshot note. */
  text: TextNode[];
  /** The snapshot the op saved (an undo: its safety copy). */
  snapshot?: string;
  /** A failure: the error ("<op> failed" without one), its status, hint, output, rolled back. */
  error?: string;
  status?: number;
  hint?: string;
  output?: string;
  rolledBack?: boolean;
  warnings?: string[];
}

/** The old opResultHtml, case for case: an assignment's, undo's or fix's outcome. */
export function opResult(rec: OpRecord): OpResult {
  const r = rec.result || {};
  const out: OpResult = { ok: !!rec.ok && !rec.running, text: [] };
  if (out.ok) {
    if (rec.op === 'folder_undo') {
      let m =
        'Undone: ' +
        count(r.entries) +
        ' entries are back as they were before the fix' +
        (Number(r.changed_since) > 0 ? '; ' + count(r.changed_since) + ' changed since the fix and were left alone' : '') +
        '.';
      if (r.undo_snapshot) {
        out.text = [m + ' Safety copy: ', { code: r.undo_snapshot }, '.'];
        out.snapshot = r.undo_snapshot;
      } else out.text = [m];
    } else if (r.entries !== undefined) {
      const m =
        'Verified: 0 entries differ. ' +
        count(r.entries) +
        ' entries changed' +
        (r.add !== undefined ? ', ' + uses(r.add) + ' added, ' + count(r.remove) + ' removed' : '') +
        '.';
      if (r.snapshot) {
        out.text = [m + ' Snapshot ', { code: r.snapshot }, ' can undo it.'];
        out.snapshot = r.snapshot;
      } else out.text = [m];
    } else if (r.bind) {
      out.text = [(r.key || 'The port') + ' now binds ' + r.bind + '.'];
    } else if (r.add !== undefined) {
      out.text = ['Done: ' + uses(r.add) + ' added, ' + count(r.remove) + ' removed; nothing changed on disk.'];
    } else {
      out.text = ['Done.'];
    }
  } else {
    out.error = rec.error || opWord(rec.op) + ' failed';
    if (rec.status !== undefined) out.status = rec.status;
    if (rec.hint) out.hint = rec.hint;
    if (rec.output) out.output = rec.output;
    if (rec.rolled_back) out.rolledBack = true;
    const snap = r.snapshot || r.undo_snapshot;
    if (snap) {
      out.snapshot = snap;
      out.text = ['Permissions snapshot ', { code: snap }, ' was saved before anything changed.'];
    }
  }
  if (rec.warnings && rec.warnings.length) out.warnings = rec.warnings;
  return out;
}

const keyOf =(u: { instance: string; key: string }) => u.instance + '/' + u.key;

/**
 * The old openAssign merge: the folder's current uses, minus remove, plus
 * add (an add replaces the same setting's use). A current undeclared use
 * with write access keeps write: true; a declared one never sends it.
 */
export function mergeUses(
  f: Pick<FolderView, 'uses'>,
  spec: { add?: FolderUse[]; remove?: { instance: string; key: string }[] }
): FolderUse[] {
  const m = new Map<string, FolderUse>();
  for (const u of f.uses || []) {
    const x: FolderUse = { instance: u.instance, key: u.key };
    if (u.subpath) x.subpath = u.subpath;
    if (!u.declared && u.access === 'write') x.write = true;
    m.set(keyOf(x), x);
  }
  for (const r of spec.remove || []) m.delete(keyOf(r));
  for (const a of spec.add || []) {
    const x: FolderUse = { instance: a.instance, key: a.key };
    if (a.subpath) x.subpath = a.subpath;
    if (a.write) x.write = true;
    m.set(keyOf(x), x);
  }
  return [...m.values()];
}

/** A subfolder as the old readAssignUses kept it: trimmed, no leading or trailing "/". */
export function cleanSub(s: string): string {
  return String(s || '')
    .trim()
    .replace(/^\/+|\/+$/g, '');
}
