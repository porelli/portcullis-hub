import { describe, it, expect, vi, afterEach } from 'vitest';
import * as React from 'react';
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { json, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';
import { AddToGroupDialog, addToGroupCandidates, addToGroupPick, candidateWords } from './add-to-group-dialog';
import { BOB, SESSIONS, directory } from '../../test/person-fixtures';

const push = vi.fn();
vi.mock('next/navigation', () => ({ usePathname: () => '/people/', useRouter: () => ({ push }) }));

const AXE_RULES = { rules: { 'color-contrast': { enabled: false } } };

afterEach(() => {
  cleanup();
  push.mockReset();
  vi.unstubAllGlobals();
});

const GROUPS = [
  { name: 'kids', members: [], rule: null },
  { name: 'office_milan', members: [], rule: { text: 'city = "Milan"' }, matches: [] },
  { name: 'helpers', members: [] },
  { name: 'lldap_admin', members: [], builtin: true, admin: true },
  { name: 'family', members: ['Bob'] },
];

describe('<AddToGroupDialog>', () => {
  it('a candidate in any case goes to its page with pick; anything else is refused', async () => {
    // The old TestAddToGroupPickJS cases.
    const c = [{ name: 'it_staff' }, { name: 'Office' }];
    expect(addToGroupPick(c, c, '  IT_STAFF ', 'carol')).toEqual({ group: 'it_staff' });
    expect(addToGroupPick(c, c, 'office', 'carol')).toEqual({ group: 'Office' });
    expect(addToGroupPick(c, [...c, { name: 'lldap_admin' }], 'lldap_admin', 'carol')).toEqual({
      error: 'lldap_admin isn’t a group carol can be added to.',
    });
    expect(addToGroupPick(c, c, '  ', 'carol')).toEqual({});
    expect(addToGroupPick([], [], 'x', 'admin')).toEqual({ error: 'No such group: x.' });
    // A member already isn't a candidate (any case).
    expect(addToGroupCandidates(GROUPS, 'bob').map((g) => g.name)).toEqual([
      'kids',
      'office_milan',
      'helpers',
      'lldap_admin',
    ]);
    const perm = new Set(['helpers']);
    expect(candidateWords(GROUPS[1]!, 'bob', perm)).toBe(
      'rule-based, doesn’t match the rule: a reason is asked on its page'
    );
    expect(candidateWords(GROUPS[2]!, 'bob', perm)).toBe('manual · permission group');
    expect(candidateWords(GROUPS[3]!, 'bob', perm)).toBe('built-in, administrators');

    mockApi({
      'GET /api/session': () => json(SESSIONS.alice),
      'GET /api/directory': () => json(directory('alice', [BOB()], { groups: GROUPS })),
    });
    const user = userEvent.setup();
    const closed: boolean[] = [];
    renderWithSession(
      <AddToGroupDialog user="bob" groups={GROUPS} permissionGroups={perm} open onOpenChange={(o) => closed.push(o)} />
    );
    const dlg = await screen.findByRole('dialog', { name: 'Add bob to a group' });
    expect(dlg).toHaveTextContent('its page opens with bob picked under Add people, not added yet.');
    const input = dlg.querySelector<HTMLInputElement>('#pa-group')!;
    expect(input.closest('[data-pick="group"]')).not.toBeNull();
    expect((await axe(dlg, AXE_RULES)).violations).toEqual([]);

    // Unknown: refused inline, nothing opens.
    await user.type(input, 'nope');
    await user.click(dlg.querySelector<HTMLElement>('[data-act="add-to-group-go"]')!);
    expect(await screen.findByText('No such group: nope.')).toHaveAttribute('role', 'alert');
    expect(push).not.toHaveBeenCalled();

    // A member already: refused.
    await user.clear(input);
    await user.type(input, 'family');
    await user.click(dlg.querySelector<HTMLElement>('[data-act="add-to-group-go"]')!);
    expect(await screen.findByText('family isn’t a group bob can be added to.')).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();

    // Another case: its own name, with pick.
    await user.clear(input);
    await user.type(input, 'KIDS');
    expect(dlg).toHaveTextContent('manual');
    await user.click(dlg.querySelector<HTMLElement>('[data-act="add-to-group-go"]')!);
    expect(push).toHaveBeenCalledWith('/groups/?name=kids&pick=bob');
    expect(closed).toEqual([false]);
  });
});
