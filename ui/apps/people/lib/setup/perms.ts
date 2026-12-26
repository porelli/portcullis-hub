/**
 * The delegated permissions (the old directory.js PERMS table, in its
 * order; TestPermissionsTableListsSignInHelp) and a permission select's
 * options.
 */
import type { Perm } from '@portcullis/ui';

export const PERMS: readonly { id: Perm; label: string; what: string }[] = [
  { id: 'edit_details', label: 'Edit details', what: 'change people’s details, one by one or by CSV import' },
  { id: 'invite', label: 'Invite people', what: 'create accounts (no groups) and re-invite the ones they created' },
  { id: 'remove', label: 'Remove people', what: 'delete accounts' },
  { id: 'sign_in_help', label: 'Help with sign-in', what: 'setup link, remove passkeys, revoke certificates' },
  { id: 'ssh_access', label: 'SSH access', what: 'grants without sudo, root or forwarding on delegable host groups' },
];

export type PermOption = { value: string; label: string; rule: boolean; eligible: boolean };

type GroupLike = { name: string; builtin?: boolean; admin?: boolean; rule?: unknown };

/**
 * "nobody" (''), then every group that is neither built-in nor an admin
 * group, sorted; a current group outside that list is kept, last, with
 * eligible false, so the current value is never hidden.
 */
export function permOptions(groups: readonly GroupLike[] | null | undefined, current: string): PermOption[] {
  const eligible = (groups || [])
    .filter((g) => !g.builtin && !g.admin)
    .map((g) => ({ value: g.name, label: g.rule ? `${g.name} (rule-based)` : g.name, rule: !!g.rule, eligible: true }))
    .sort((a, b) => (a.value < b.value ? -1 : a.value > b.value ? 1 : 0));
  const out: PermOption[] = [{ value: '', label: 'nobody', rule: false, eligible: true }, ...eligible];
  if (current && !eligible.some((o) => o.value === current)) {
    out.push({ value: current, label: `${current} (not eligible)`, rule: false, eligible: false });
  }
  return out;
}
