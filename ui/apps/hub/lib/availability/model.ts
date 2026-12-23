/**
 * An instance's availability on Kubernetes (contract §20.6, the old
 * web/availability.js): the priority words, the Runs on choices, the
 * PUT's body and the N−1 rows (§20.7). Pure: the Availability tab and the
 * setup form's priority (3d) share it.
 *
 * GET /api/instances/{id}/availability → AvailabilityView
 * PUT /api/instances/{id}/availability AvailabilityBody → AvailabilityView,
 *   or 409 AvailabilityRefusal {error, n_minus_1}: a raise to Critical or
 *   High the N−1 check refuses. Sending the same body again with
 *   confirm_n_minus_1: true is "Raise anyway". A plain 409 Error (no
 *   n_minus_1, e.g. "availability needs Kubernetes") is not a refusal.
 */
import type { AvailabilityBody, AvailabilityNode, AvailabilityRefusal, AvailabilityView, NMinus1Result } from '@portcullis/api';

export type Priority = AvailabilityBody['priority'];
export type Mode = AvailabilityBody['runs_on']['mode'];
export type PreferKind = 'class' | 'site' | 'nodes';

export interface PriorityWords {
  value: Priority;
  label: string;
  /** What the priority does (the old PRIORITIES' third column). */
  words: string;
}

export const PRIORITIES: readonly PriorityWords[] = [
  { value: 'critical', label: 'Critical', words: 'keeps running first: may push Normal and Low apps off a full node' },
  { value: 'high', label: 'High', words: 'keeps running before Normal and Low' },
  { value: 'normal', label: 'Normal', words: 'the default' },
  { value: 'low', label: 'Low', words: 'first to stop when the cluster is short of room; never pushes another app off' },
];

/** The sentence under the priority select. */
export const RAISE_NOTE = 'Raising it to Critical or High first checks that the cluster still has room if any one node fails.';

/** The Save button's note. */
export const RESTART_NOTE = 'An enabled instance restarts to apply the change.';

/** A priority's label ("High"); an unknown value as is. */
export function priorityLabel(p: string): string {
  return PRIORITIES.find((x) => x.value === p)?.label ?? p;
}

/** A priority's option text: "High — keeps running before Normal and Low". */
export function priorityOption(p: string): string {
  const w = PRIORITIES.find((x) => x.value === p);
  return w ? w.label + ' — ' + w.words : p;
}

/** The status after a refused or cancelled change: the saved choice stays. */
export function notChanged(saved: string): string {
  return 'Not changed: still ' + priorityLabel(saved) + '.';
}

export const MODES: readonly { value: Mode; label: string; hint: string }[] = [
  { value: 'anywhere', label: 'Anywhere', hint: 'the scheduler picks' },
  { value: 'prefer', label: 'Prefer', hint: 'moves elsewhere when those are full or down' },
  { value: 'only', label: 'Only these nodes', hint: 'stops if they are all down' },
];

export const CLASSES = ['home', 'cloud'] as const;

/** The small node's note in the node list. */
export const SMALL_NOTE = 'small: only with “Only these nodes”';

/** The tab's editable copy of a choice (the old draft). */
export interface AvailForm {
  priority: Priority;
  mode: Mode;
  prefer: PreferKind;
  cls: string;
  site: string;
  nodes: string[];
}

/** The cluster's sites, sorted, once each. */
export function sitesOf(nodes: readonly AvailabilityNode[]): string[] {
  return [...new Set(nodes.map((n) => n.site).filter(Boolean))].sort();
}

/** The form for view v's saved choice (the old draftOf); no site saved = the first site. */
export function formOf(v: AvailabilityView): AvailForm {
  const r = v.runs_on || { mode: 'anywhere' };
  const mode = r.mode || 'anywhere';
  const prefer: PreferKind = mode === 'prefer' ? (r.class ? 'class' : r.site ? 'site' : 'nodes') : 'class';
  return {
    priority: v.priority || 'normal',
    mode,
    prefer,
    cls: r.class || 'home',
    site: r.site || sitesOf(v.nodes || [])[0] || '',
    nodes: (r.nodes || []).slice(),
  };
}

/** Node n is off in form f: a small node under Prefer (it takes only pinned instances). */
export function nodeOff(f: AvailForm, n: AvailabilityNode): boolean {
  return f.mode === 'prefer' && n.small;
}

/**
 * The PUT's body for form f (the old bodyOf). With the cluster's nodes, a
 * node that isn't offered (off, or no longer listed) is never sent
 * (TestWebAvailabilityDisabledNodeNotSent). confirm adds
 * confirm_n_minus_1 ("Raise anyway").
 */
export function availBody(f: AvailForm, nodes?: readonly AvailabilityNode[], confirm = false): AvailabilityBody {
  const picked = () => {
    let names = f.nodes.slice();
    if (nodes) {
      const offered = new Set(nodes.filter((n) => !nodeOff(f, n)).map((n) => n.name));
      names = names.filter((x) => offered.has(x));
    }
    return [...new Set(names)].sort();
  };
  const runs: AvailabilityBody['runs_on'] = { mode: f.mode };
  if (f.mode === 'prefer') {
    if (f.prefer === 'class') runs.class = f.cls;
    else if (f.prefer === 'site') runs.site = f.site;
    else runs.nodes = picked();
  } else if (f.mode === 'only') runs.nodes = picked();
  const b: AvailabilityBody = { priority: f.priority, runs_on: runs };
  if (confirm) b.confirm_n_minus_1 = true;
  return b;
}

/** The setup form's priority after the create (Runs on stays Anywhere; the old setPriority's body). */
export function priorityBody(priority: Priority, confirm = false): AvailabilityBody {
  const b: AvailabilityBody = { priority, runs_on: { mode: 'anywhere' } };
  if (confirm) b.confirm_n_minus_1 = true;
  return b;
}

/** j is the N−1 refusal (it has n_minus_1), not a plain 409 Error. */
export function isRefusal(j: unknown): j is AvailabilityRefusal {
  return !!j && typeof j === 'object' && typeof (j as { error?: unknown }).error === 'string' && Array.isArray((j as { n_minus_1?: unknown }).n_minus_1);
}

export type N1Level = 'fits' | 'tight' | 'doesnt_fit' | 'unknown';

export interface N1Row {
  node: string;
  level: N1Level;
  /** The level's word, always shown (never colour alone). */
  words: string;
  /** Who wouldn't have room: the unplaced, then the evicted "(pushed off)". */
  who: string[];
}

const LEVELS: Record<string, [N1Level, string]> = {
  green: ['fits', 'fits'],
  yellow: ['tight', 'tight'],
  red: ['doesnt_fit', "doesn't fit"],
};

/** The N−1 rows; any level but green, yellow or red is unknown (never a false fits). */
export function n1Rows(results: readonly NMinus1Result[] | null | undefined): N1Row[] {
  return (results || []).map((r) => {
    const [level, words] = LEVELS[r.level] ?? (['unknown', 'unknown'] as [N1Level, string]);
    return { node: r.node, level, words, who: [...(r.unplaced || []), ...(r.evicted || []).map((p) => p + ' (pushed off)')] };
  });
}

/**
 * Why the N−1 check says nothing useful, '' when it does: a single node
 * (nothing to fail over to), no nodes, no result, or every node unknown
 * (the check couldn't judge the cluster).
 */
export function n1Problem(nodes: readonly AvailabilityNode[], results: readonly NMinus1Result[] | null | undefined): string {
  const res = results || [];
  if (!nodes.length) return "The N−1 check can't run: the cluster reports no nodes.";
  if (nodes.length === 1) return "The N−1 check can't run on a single node: if it fails, everything on it stops.";
  if (!res.length) return 'The N−1 check gave no result: nothing is known to fit if a node fails.';
  if (res.every((r) => !(r.level in LEVELS))) {
    return "The N−1 check can't judge the cluster right now: nothing is known to fit if a node fails. Saving a change that doesn't raise the priority still works.";
  }
  return '';
}
