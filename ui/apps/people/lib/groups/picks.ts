/**
 * Add people's staged picks and their words (the old pickCandidates,
 * pickAddLabel, pendingNote, pickChips, leaveOk and pickSubmit checks).
 * Picked people are only staged: nothing is sent until Add.
 */
import { lc, type DirGroup, type DirLike } from './rows';

export type Picks = { group: string; users: string[]; until: string; reason: string };

/** Who can be picked: not protected, and not already added (an active added-by-hand entry on a rule group, a member on a manual one). */
export function pickCandidates(g: DirGroup, dir: DirLike): string[] {
  const has = g.rule
    ? new Set((g.exceptions || []).filter((e) => e.include && !e.expired).map((e) => lc(e.user)))
    : new Set((g.members || []).map(lc));
  return dir.users.filter((u) => !u.protected && !has.has(lc(u.username))).map((u) => u.username);
}

const people = (n: number) => (n === 1 ? '1 person' : `${n} people`);

/** "Add" / "Add 1 person" / "Add 3 people". */
export function addLabel(n: number): string {
  return n ? `Add ${people(n)}` : 'Add';
}

/** The status line under the chips ('' with no picks). */
export function pendingNote(n: number): string {
  if (!n) return '';
  return `${n === 1 ? '1 person is' : `${n} people are`} picked but not added yet: press ${addLabel(n)}.`;
}

/** A chip's note: whether the person matches the rule (rule groups only). */
export function chipNote(g: DirGroup, u: string): string {
  if (!g.rule) return '';
  const matches = new Set(('matches' in g && g.matches ? g.matches : []).map(lc));
  return matches.has(lc(u)) ? 'already matches the rule' : 'doesn’t match the rule';
}

/** The leave dialog's words while picks are pending. */
export function leaveWords(p: Picks): { title: string; body: string; leave: string } {
  const names = p.users.join(', ');
  return {
    title: `Leave without adding ${names}?`,
    body: `${names} ${p.users.length === 1 ? 'is' : 'are'} picked but not added to ${p.group} yet.`,
    leave: 'Leave without adding',
  };
}

/** Why Add can't send yet ('' when it can). */
export function submitProblem(g: DirGroup, p: Picks): string {
  if (!p.users.length) return 'Pick at least one person';
  if (g.rule && !p.reason.trim()) return `${g.name} is rule-based: adding by hand needs a reason`;
  return '';
}
