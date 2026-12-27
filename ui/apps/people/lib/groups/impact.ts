/**
 * What a group write does, in words: Delete group's impact (the old
 * deleteWhat), and the any-field switch's questions (the mockup's anyon /
 * anyoff dialogs; the old anyFieldOffText and suspendRemovals).
 */
import type { components } from '@portcullis/api';
import { PERMS } from '../setup/perms';
import { lc, type DirGroup } from './rows';

/** GET /api/directory/groups/{g}/uses. */
export type GroupUses = components['schemas']['GroupUsesView'];

export const ANY_FIELD_LABEL = 'Allow any profile field in this group’s rule';
export const ANY_FIELD_WARN =
  'A person who can edit these fields for others (a delegate with Edit details) could then grant this group’s rights.';

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;

/** A delegated permission's label ("Help with sign-in"); an unknown one as sent. */
export function permLabel(p: string): string {
  return PERMS.find((x) => x.id === p)?.label || p;
}

/** What deleting g removes (uses null: they couldn't be read). */
export function deleteWhat(g: DirGroup, uses: GroupUses | null): string {
  const parts = [plural((g.members || []).length, 'membership') + ' (they are signed out)'];
  if (g.rule) parts.push('the rule and its ' + plural((g.exceptions || []).length, 'entry', 'entries'));
  if (uses) {
    if (uses.settings.length) parts.push(plural(uses.settings.length, 'app setting row') + ' naming it');
    if (uses.permissions.length) {
      parts.push(
        'the ' +
          uses.permissions.map(permLabel).join(', ') +
          ' permission' +
          (uses.permissions.length > 1 ? 's' : '') +
          ' (nobody holds it then)'
      );
    }
    if (uses.apps.length) {
      parts.push('access through it to ' + Array.from(new Set(uses.apps.map((a) => a.name || a.instance))).join(', '));
    }
    if (uses.ssh.length)
      parts.push('SSH access through it (' + uses.ssh.join(', ') + '; its grants then grant nothing)');
  } else {
    parts.push('every app setting row and permission naming it');
  }
  return 'Deleting ' + g.name + ' removes ' + parts.join('; ') + '.';
}

/**
 * Who turning the any-field option off would remove from g: its members
 * without an active added-by-hand entry, protected accounts left out (the
 * evaluation of a suspended rule).
 */
export function suspendRemovals(g: DirGroup, isProtected: (u: string) => boolean): string[] {
  const kept = new Set((g.exceptions || []).filter((e) => e.include && !e.expired).map((e) => lc(e.user)));
  return (g.members || []).filter((u) => !kept.has(lc(u)) && !isProtected(u));
}

export type ConfirmWords = { title: string; body: string; confirm: string };

/** The question before turning the option on. */
export function anyFieldOnWords(g: string): ConfirmWords {
  return { title: `Turn on “${ANY_FIELD_LABEL}” for ${g}?`, body: ANY_FIELD_WARN, confirm: 'Turn on' };
}

/** The question before turning it off, naming the n people it removes. */
export function anyFieldOffWords(g: string, n: number): ConfirmWords {
  return {
    title: `Turn off “${ANY_FIELD_LABEL}” for ${g}?`,
    body: `Turning this off removes ${n === 1 ? '1 person' : `${n} people`} the rule added from ${g} (people you added by hand stay).`,
    confirm: n ? `Turn off and remove ${n}` : 'Turn off',
  };
}
