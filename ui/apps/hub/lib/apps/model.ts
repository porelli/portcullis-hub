/**
 * The Apps list's model (contract §11.7, §11.9): app and instance names,
 * an instance's status words, the users-group names line, the rows
 * grouped by app and the header line. Plain strings only: React escapes
 * them, the model never builds HTML.
 */
import type { CatalogEntry, DirectoryUser, InstanceView, OpRecord, OpSummary } from '@portcullis/api';
import { opWords } from '../../components/op/op-words';
import { plural } from '../updates/format';

/** GET /api/templates keyed by its entries' id (the old catalogCache). */
export type CatalogMap = Record<string, CatalogEntry>;

/** A template's app name, else the template id (one the catalog doesn't know). */
export function appName(template: string, catalog?: CatalogMap): string {
  const t = catalog && catalog[template];
  return t ? t.manifest.name || template : template;
}

/** The instance's name: the Hub's, else "<App> · <label or id>". */
export function instName(i: InstanceView, catalog?: CatalogMap): string {
  return i.name || appName(i.template, catalog) + ' · ' + (i.label || i.id);
}

/**
 * The logo fallback's letters: the first letter; when an earlier app in
 * the list already took it (taken), plus the second capital (lowercase),
 * else the next letter: "S" then "St", "N" then "Nb" for NetBird. A
 * second letter whose pair is taken too is skipped for the next one
 * ("Gi" taken: "Gt").
 */
export function initials(name: string, taken?: ReadonlySet<string>): string {
  const letters = Array.from(name.trim());
  const first = (letters[0] ?? '?').toUpperCase();
  if (!taken || !taken.has(first)) return first;
  const rest = letters.slice(1);
  const capitals = rest.filter((c) => c !== c.toLowerCase() && c === c.toUpperCase());
  const others = rest.filter((c) => /\p{L}|\p{N}/u.test(c));
  const pairs = [...capitals, ...others].map((c) => first + c.toLowerCase());
  return pairs.find((p) => !taken.has(p)) ?? pairs[0] ?? first;
}

export const JOB_WORDS = {
  done: 'setup job done',
  failed: 'setup job failed',
  missing: 'setup job never ran',
  running: 'setup job running',
  pending: 'setup job pending',
};

export type StatusTone = 'success' | 'warn' | 'danger' | 'info' | 'muted' | 'accent';
export type StatusDot = 'running' | 'partial' | 'stopped' | 'busy' | 'none';
export interface InstStatus {
  text: string;
  tone: StatusTone;
  dot: StatusDot;
}

/** "step <n> of <m>": the running step (else the steps done so far). */
function stepText(r: OpRecord): string {
  const steps = r.steps || [];
  if (!steps.length) return '';
  const at = steps.findIndex((s) => s.state === 'running');
  const n = at >= 0 ? at + 1 : Math.max(1, steps.filter((s) => s.state === 'done').length);
  return ' · step ' + n + ' of ' + steps.length;
}

/**
 * An instance's status words (the old instStatus): a running operation
 * first ("Enabling · step 2 of 4"), then its state. op is its last
 * operation's summary (GET /api/instances/ops), running its record while
 * that operation runs.
 */
export function instStatus(i: InstanceView, op?: OpSummary, running?: OpRecord): InstStatus {
  if (running && running.running) {
    return { text: opWords(running.op).ing + stepText(running), tone: 'accent', dot: 'busy' };
  }
  if (op && op.running) return { text: opWords(op.op).ing + '…', tone: 'accent', dot: 'busy' };

  switch (i.state) {
    case 'enabled': {
      const s = i.status;
      if (!s) {
        if (i.status_error) return { text: 'status unknown: ' + i.status_error, tone: 'muted', dot: 'none' };
        return { text: 'enabled · checking…', tone: 'info', dot: 'none' };
      }
      if (!s.total) return { text: 'not running · no containers', tone: 'danger', dot: 'stopped' };
      const job = s.job ? ' · ' + JOB_WORDS[s.job] : '';
      const fine = s.running === s.total;
      // A failed or missing setup job is a failure: red, like its pill.
      const jobBad = s.job === 'failed' || s.job === 'missing';
      const bad = jobBad || !s.running;
      return {
        text: (s.running ? 'running · ' : 'not running · ') + s.running + ' of ' + s.total + job,
        tone: bad ? 'danger' : fine ? 'success' : 'warn',
        dot: bad ? 'stopped' : fine ? 'running' : 'partial',
      };
    }
    case 'created':
      return { text: 'not started yet', tone: 'info', dot: 'none' };
    case 'disabled':
      return { text: 'stopped', tone: 'muted', dot: 'none' };
    case 'deleting':
      return { text: 'delete not finished', tone: 'warn', dot: 'partial' };
    case 'restoring':
      return { text: 'restore not finished', tone: 'warn', dot: 'partial' };
    case 'error':
      if (i.error) return { text: "can't run: " + i.error, tone: 'danger', dot: 'stopped' };
      return { text: 'last ' + ((op && op.op) || 'operation') + ' failed', tone: 'danger', dot: 'stopped' };
  }
  return { text: i.state || '', tone: 'muted', dot: 'none' };
}

/**
 * Members by first name (the display name's first word, else the
 * username), sorted; more than max: "a, b, … +N".
 */
export function namesLine(members: string[], users: DirectoryUser[], max: number): string {
  const byName = new Map(users.map((u) => [u.username, u]));
  const names = members
    .map((m) => {
      const u = byName.get(m);
      return (u && String(u.display_name || '').trim().split(/\s+/)[0]) || m;
    })
    .sort((a, b) => a.localeCompare(b));
  return names.length <= max ? names.join(', ') : names.slice(0, max).join(', ') + ', … +' + (names.length - max);
}

export interface AppGroup {
  template: string;
  name: string;
  initials: string;
  multi: boolean;
  instances: InstanceView[];
}

/**
 * The instances grouped by template, sorted by app name, each group's
 * instances by name. A template the catalog doesn't know keeps its own
 * group, named by its id.
 */
export function groupRows(instances: InstanceView[], catalog?: CatalogMap): AppGroup[] {
  const byTemplate = new Map<string, InstanceView[]>();
  for (const i of instances) {
    const list = byTemplate.get(i.template);
    if (list) list.push(i);
    else byTemplate.set(i.template, [i]);
  }
  const groups = [...byTemplate].map(([template, list]) => ({
    template,
    name: appName(template, catalog),
    multi: !!(catalog && catalog[template] && catalog[template].manifest.instances === 'multi'),
    instances: list
      .map((i) => ({ i, n: instName(i, catalog) }))
      .sort((a, b) => a.n.localeCompare(b.n) || a.i.id.localeCompare(b.i.id))
      .map((x) => x.i),
  }));
  groups.sort((a, b) => a.name.localeCompare(b.name) || a.template.localeCompare(b.template));
  // The catalog's apps take their letters first, so a template that left
  // the catalog (named by its id) never moves an app's drawn letters:
  // ghost becomes "Gh", Gitea stays "G".
  const known = (t: string) => !!(catalog && catalog[t]);
  const taken = new Set<string>();
  const letters = new Map<string, string>();
  for (const g of [...groups.filter((g) => known(g.template)), ...groups.filter((g) => !known(g.template))]) {
    const l = initials(g.name, taken);
    taken.add(l);
    letters.set(g.template, l);
  }
  return groups.map((g) => ({ ...g, initials: letters.get(g.template)! }));
}

/**
 * The list's header: "11 instances of 9 apps · 6 running · 2 need
 * attention · 1 operation running" (short, the phone's: without the apps
 * and operations). shown, for a filtered list: "Showing 2 of 11
 * instances". Empty parts are left out.
 */
export function headerLine(
  instances: InstanceView[],
  attention: Set<string>,
  runningOps: number,
  short: boolean,
  shown?: number
): string {
  const n = instances.length;
  if (!n) return 'No apps installed';
  if (shown !== undefined && shown < n) return 'Showing ' + shown + ' of ' + plural(n, 'instance');
  const apps = new Set(instances.map((i) => i.template)).size;
  const running = instances.filter((i) => i.status && i.status.running > 0).length;
  const need = instances.filter((i) => attention.has(i.id)).length;
  const parts = [plural(n, 'instance') + (short ? '' : ' of ' + plural(apps, 'app'))];
  if (running) parts.push(running + ' running');
  if (need) parts.push(need + (need === 1 ? ' needs' : ' need') + ' attention');
  if (runningOps && !short) parts.push(plural(runningOps, 'operation') + ' running');
  return parts.join(' · ');
}
