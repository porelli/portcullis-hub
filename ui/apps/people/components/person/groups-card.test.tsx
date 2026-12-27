import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { rolesOf } from '@portcullis/ui';
import { json, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';
import { GroupsCard } from './groups-card';
import { sectionsFor } from '../../lib/person/viewer';
import { ALL, BOB, CAROL, NONE, SESSIONS, findEl, person, withTrailingSlash } from '../../test/person-fixtures';

withTrailingSlash();

vi.mock('next/navigation', () => ({ usePathname: () => '/people/', useRouter: () => ({ push: vi.fn() }) }));

const AXE_RULES = { rules: { 'color-contrast': { enabled: false } } };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-22T12:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const bobWithMemberships = (can = ALL) =>
  person({
    ...BOB(can),
    memberships: [
      { group: 'family', how: 'manual' },
      { group: 'users_nextcloud-family', how: 'rule' },
      { group: 'kids', how: 'exception', until: '2027-01-06T00:00:00Z' },
      { group: 'odd', how: 'telepathy' },
    ],
  });

describe('<GroupsCard>', () => {
  it('memberships with words, links and Add to group by can', async () => {
    mockApi({ 'GET /api/session': () => json(SESSIONS.alice) });
    const onAdd = vi.fn();
    const u = bobWithMemberships();
    const r = renderWithSession(
      <GroupsCard user={u} sections={sectionsFor(u, 'alice', rolesOf(SESSIONS.alice))} viewerAdmin onAdd={onAdd} />
    );
    const h = await screen.findByRole('heading', { name: 'Groups' });
    expect(h.id).toBe('pd-pp-groups-h');
    const rows = [...r.container.querySelectorAll('li[data-group]')];
    expect(rows.map((li) => li.getAttribute('data-group'))).toEqual([
      'family',
      'users_nextcloud-family',
      'kids',
      'odd',
    ]);
    expect(rows.map((li) => li.textContent)).toEqual([
      'familymember',
      'users_nextcloud-familymatches the rule',
      'kidsadded by handuntil 6 Jan 2027',
      'odd',
    ]);
    expect(rows[0]!.querySelector('a')).toHaveAttribute('href', '/groups/?name=family');
    const add = await findEl(r.container, '[data-act="add-to-group"]');
    expect(add).toHaveAttribute('data-user', 'bob');
    await userEvent.click(add);
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(r.container).toHaveTextContent('Memberships change on each group’s page.');
    expect((await axe(r.container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // A delegate who may edit carol: the until only, and who changes memberships.
    mockApi({ 'GET /api/session': () => json(SESSIONS.dana) });
    const c = person({
      ...CAROL({ ...NONE, edit: true }),
      memberships: [{ group: 'users_nextcloud-family', how: 'exception', until: '2027-01-31T00:00:00Z' }],
    });
    const d = renderWithSession(
      <GroupsCard
        user={c}
        sections={sectionsFor(c, 'dana', rolesOf(SESSIONS.dana))}
        viewerAdmin={false}
        onAdd={onAdd}
      />
    );
    await screen.findByRole('heading', { name: 'Groups' });
    expect(d.container.querySelector('li')!.textContent).toBe('users_nextcloud-familyuntil 31 Jan 2027');
    expect(d.container.querySelector('[data-act="add-to-group"]')).toBeNull();
    expect(d.container).toHaveTextContent('Only an admin changes memberships.');
    cleanup();

    // No groups.
    mockApi({ 'GET /api/session': () => json(SESSIONS.bob) });
    const none = person({ username: 'z' });
    renderWithSession(
      <GroupsCard
        user={none}
        sections={sectionsFor(none, 'bob', rolesOf(SESSIONS.bob))}
        viewerAdmin={false}
        onAdd={onAdd}
      />
    );
    expect(await screen.findByText('No groups.')).toBeInTheDocument();
  });
});
