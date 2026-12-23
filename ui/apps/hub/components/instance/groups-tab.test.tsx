import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { DirectoryView, InstanceView } from '@portcullis/api';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { GroupsTab } from './groups-tab';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { renderPage, servePage } from '../../test/instance-render';
import { FAMILY, familyInstance, pageDirectory } from '../../test/fixtures/instance';
import { IMPERSONATING, json, makeSession } from '../../../../packages/ui/test/session-fixture';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/apps/instance',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const USERS = 'users_' + FAMILY;
const ADMINS = 'admin_' + FAMILY;
const RULE = 'family_adults or family_kids';
const CREATED_NOTE =
  'These groups were created for this instance; deleting it deletes them too (kept, with a warning, if anything else uses them). People and groups are managed on People.';
const EXISTING_NOTE =
  "This instance uses existing groups, chosen when it was created. That can't change: create a new instance and restore a backup into it. Deleting the instance never deletes them. People and groups are managed on People.";

/** The mockup's frame: the users group rule-based (4 people), the admins group missing. */
const inst: InstanceView = { ...familyInstance, admin_group: ADMINS };
function directory(o: { admins?: boolean } = {}): DirectoryView {
  const users = pageDirectory.groups.find((g) => g.name === USERS)!;
  return {
    ...pageDirectory,
    groups: [
      ...pageDirectory.groups.filter((g) => g.name !== USERS && (o.admins || g.name !== ADMINS)),
      { ...users, rule: { text: RULE, expr: null } },
    ],
  };
}

const card = (role: string) => document.querySelector<HTMLElement>(`[data-grp-card="${role}"]`)!;

describe('<GroupsTab>', () => {
  it('users card lists names and the rule', async () => {
    servePage({ routes: { 'GET /api/directory': () => json(directory()) } });
    const { container } = renderPage(<GroupsTab inst={inst} />);
    await waitFor(() => expect(card('users')).toHaveTextContent('Who can use it · 4 people'));
    const users = card('users');
    expect(within(users).getByRole('heading', { level: 2 })).toHaveTextContent('Users · ' + USERS);
    expect(users).toHaveTextContent('Who can use it · 4 people · rule: ' + RULE);
    expect(users).toHaveTextContent('rule-based');
    // namesLine: first names, sorted.
    expect(within(users).getByText('Anna, Lea, Marco, Tom')).toBeInTheDocument();
    const manage = within(users).getByRole('link', { name: 'Manage on People ↗' });
    expect(manage).toHaveAttribute('href', 'https://people.example.test/#groups/' + USERS);
    expect(manage).toHaveAttribute('target', '_blank');
    expect(screen.getByText(CREATED_NOTE)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('a group added by hand, more than 12 people and nobody yet', async () => {
    const names = Array.from({ length: 14 }, (_, n) => 'p' + String(n).padStart(2, '0'));
    const d = directory({ admins: true });
    d.groups = d.groups.map((g) =>
      g.name === USERS ? { ...g, rule: null, members: names } : g.name === ADMINS ? { ...g, members: [] } : g
    );
    servePage({ routes: { 'GET /api/directory': () => json(d) } });
    renderPage(<GroupsTab inst={inst} />);
    await waitFor(() => expect(card('users')).toHaveTextContent('Who can use it · 14 people'));
    expect(card('users')).toHaveTextContent('added by hand');
    expect(card('users')).not.toHaveTextContent('rule:');
    expect(card('users')).toHaveTextContent(names.slice(0, 12).join(', ') + ', … +2');
    expect(card('admins')).toHaveTextContent('Who administers it · 0 people');
    expect(card('admins')).toHaveTextContent('Nobody yet.');
    expect(document.querySelector('[data-pg-create-groups]')).toBeNull();
  });

  it('missing admins group offers Create missing groups and posts {id}', async () => {
    let created = false;
    const sent = servePage({
      routes: {
        'GET /api/directory': () => json(directory({ admins: created })),
        'POST /api/instances/missing-groups': () => {
          created = true;
          return json({ results: [{ instance: FAMILY, created: [ADMINS] }] });
        },
      },
    });
    const { container } = renderPage(<GroupsTab inst={inst} />);
    await waitFor(() => expect(card('admins')).toHaveTextContent("This group doesn't exist."));
    const admins = card('admins');
    expect(within(admins).getByRole('heading', { level: 2 })).toHaveTextContent('Admins · ' + ADMINS);
    const create = within(admins).getByRole('button', { name: 'Create missing groups' });
    expect(create).toHaveAttribute('data-pg-create-groups', FAMILY);
    expect(within(admins).getByRole('link', { name: 'Manage on People ↗' })).toHaveAttribute(
      'href',
      'https://people.example.test/#groups/' + ADMINS
    );
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    await userEvent.click(create);
    // The handler's body is {ids: [...]} (decodeStrict refuses {id}).
    await waitFor(() =>
      expect(sent.filter((s) => s.method === 'POST')).toEqual([
        { method: 'POST', path: '/api/instances/missing-groups', query: '', body: { ids: [FAMILY] } },
      ])
    );
    expect(await screen.findByText('Created ' + ADMINS)).toBeInTheDocument();
    // The directory is invalidated and read again: the group is there now.
    await waitFor(() => expect(card('admins')).toHaveTextContent('Who administers it · 1 person'));
    expect(document.querySelector('[data-pg-create-groups]')).toBeNull();
  });

  it('a refused create shows inline next to the button', async () => {
    servePage({
      routes: {
        'GET /api/directory': () => json(directory()),
        'POST /api/instances/missing-groups': () =>
          json({ results: [{ instance: FAMILY, created: [], error: 'LLDAP refused the group' }] }),
      },
    });
    renderPage(<GroupsTab inst={inst} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Create missing groups' }));
    const alert = await within(card('admins')).findByRole('alert');
    expect(alert).toHaveTextContent('No group created — ' + FAMILY + ': LLDAP refused the group');
  });

  it('a missing users group: nobody can sign in', async () => {
    const d = directory({ admins: true });
    d.groups = d.groups.filter((g) => g.name !== USERS);
    servePage({ routes: { 'GET /api/directory': () => json(d) } });
    renderPage(<GroupsTab inst={inst} />);
    await waitFor(() =>
      expect(card('users')).toHaveTextContent("This group doesn't exist: nobody can sign in to this app.")
    );
  });

  it('existing-groups wording', async () => {
    servePage({ routes: { 'GET /api/directory': () => json(directory()) } });
    const bound: InstanceView = { ...inst, groups_mode: 'existing' };
    const { container } = renderPage(<GroupsTab inst={bound} />);
    await waitFor(() => expect(card('admins')).toHaveTextContent("This group doesn't exist."));
    expect(screen.getByText(EXISTING_NOTE)).toBeInTheDocument();
    expect(screen.queryByText(CREATED_NOTE)).toBeNull();
    expect(card('users')).toHaveTextContent('existing group');
    expect(card('admins')).toHaveTextContent('existing group');
    // The Hub never re-creates a bound group.
    expect(card('admins')).toHaveTextContent(
      'The Hub never re-creates a group an instance was bound to: create it again on People.'
    );
    expect(document.querySelector('[data-pg-create-groups]')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('no groups: anyone signed in reaches it', async () => {
    servePage({ routes: { 'GET /api/directory': () => json(directory()) } });
    renderPage(<GroupsTab inst={{ ...inst, access_group: '', admin_group: '' }} />);
    expect(
      await screen.findByText('This app has no users or admins group: Portcullis lets anyone signed in reach it.')
    ).toBeInTheDocument();
    expect(document.querySelector('[data-grp-card]')).toBeNull();
  });

  it('directory unreadable warning', async () => {
    servePage({
      routes: { 'GET /api/directory': () => json({ ...directory(), available: false, reason: 'LLDAP timed out' }) },
    });
    const { container } = renderPage(<GroupsTab inst={inst} />);
    const warn = await screen.findByText(
      "The people directory can't be read right now: LLDAP timed out. Who is in the groups isn't shown."
    );
    expect(warn).toBeInTheDocument();
    // Who is in them isn't shown, nor whether they exist.
    expect(card('users')).toHaveTextContent('Who can use it.');
    expect(card('admins')).toHaveTextContent('Who administers it.');
    expect(card('users')).not.toHaveTextContent('rule-based');
    expect(document.querySelector('[data-pg-create-groups]')).toBeNull();
    expect(within(card('users')).getByRole('link', { name: 'Manage on People ↗' })).toBeInTheDocument();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('a failed directory read names the error', async () => {
    servePage({ routes: { 'GET /api/directory': () => json({ error: 'directory down' }, 502) } });
    renderPage(<GroupsTab inst={inst} />);
    const warn = await screen.findByText(/^The people directory can't be read right now/);
    expect(warn.textContent).toMatch(/^The people directory can't be read right now: .+\. Who is in the groups isn't shown\.$/);
  });

  it('impersonating: Create missing groups is disabled with the reason', async () => {
    servePage({
      session: makeSession({ impersonation: IMPERSONATING }),
      routes: { 'GET /api/directory': () => json(directory()) },
    });
    renderPage(<GroupsTab inst={inst} />);
    const create = await screen.findByRole('button', { name: 'Create missing groups' });
    await waitFor(() => expect(create).toBeDisabled());
    expect(create.closest('[data-write-blocked]')).toHaveTextContent(READ_ONLY_REASON);
    // Reads still work: the members and the People link.
    expect(card('users')).toHaveTextContent('Anna, Lea, Marco, Tom');
  });
});
