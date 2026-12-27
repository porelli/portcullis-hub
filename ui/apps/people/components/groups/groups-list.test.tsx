/**
 * Plan 9c Task 4: the groups list (the old renderGroups / renderGroupTable
 * and New group): rows, kinds, counts, the search, New group for
 * administrators, the note for anyone else, hostile names as text.
 */
import { describe, it, expect, afterEach, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { READ_ONLY_REASON, useDirectory } from '@portcullis/ui';
import { json } from '../../../../packages/ui/test/session-fixture';
import { AXE, IMPERSONATING_SESSION, adminSession, renderSetup, serveSetup, stubWide } from '../../test/setup-harness';
import { ROLES } from '../../test/dir-fixture';
import { group, groupsDirectory, GROUPS } from '../../test/groups-data';
import { GroupsList } from './groups-list';

const push = vi.fn();
vi.mock('next/navigation', () => ({
  usePathname: () => '/groups/',
  useRouter: () => ({ push, replace: vi.fn(), prefetch: vi.fn() }),
}));

beforeAll(() => {
  process.env.__NEXT_TRAILING_SLASH = '1';
});
afterAll(() => {
  delete process.env.__NEXT_TRAILING_SLASH;
});
beforeEach(() => {
  stubWide(true);
  push.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function Live() {
  const q = useDirectory();
  return q.data ? <GroupsList dir={q.data} /> : null;
}

const bob = () => adminSession({ user: 'bob', roles: ROLES.bob });
const rowOf = (name: string) => document.querySelector(`tr[data-group="${CSS.escape(name)}"]`) as HTMLElement;

describe('GroupsList', () => {
  it('rows, kinds, counts and the status line', async () => {
    serveSetup({}, { view: () => groupsDirectory() });
    const r = renderSetup(<Live />);
    await screen.findByRole('heading', { level: 1, name: 'Groups' });
    expect(screen.getByText('8 groups · 3 rule-based · 2 give extra rights')).toBeInTheDocument();
    expect(r.container.querySelectorAll('tr[data-group]')).toHaveLength(8);
    expect(within(rowOf('users_nextcloud-family')).getByText('rule-based')).toBeInTheDocument();
    expect(within(rowOf('family')).getByText('manual')).toBeInTheDocument();
    expect(within(rowOf('lldap_admin')).getByText('built-in')).toBeInTheDocument();
    expect(within(rowOf('lldap_admin')).getByText('administrators')).toBeInTheDocument();
    expect(within(rowOf('lldap_admin')).getByText('everything (administrators)')).toBeInTheDocument();
    expect(within(rowOf('family')).getByText('4')).toBeInTheDocument();
    // An administrator's apps link to the Hub, in a new tab.
    const jelly = within(rowOf('family')).getByRole('link', { name: /jellyfin/ });
    expect(jelly).toHaveAttribute('href', 'https://hub.example.test/apps/instance/?id=jellyfin');
    expect(jelly).toHaveAttribute('target', '_blank');
    expect(
      within(rowOf('helpers')).getByText(/Edit details, Invite people, Help with sign-in, SSH access \(permissions\)/)
    ).toBeInTheDocument();
    // Each row links to its page.
    expect(
      within(rowOf('users_nextcloud-family')).getByRole('link', { name: 'users_nextcloud-family' })
    ).toHaveAttribute('href', '/groups/?name=users_nextcloud-family');
    expect((await axe(r.container, AXE)).violations).toEqual([]);
  });

  it('search by group or app', async () => {
    serveSetup({}, { view: () => groupsDirectory() });
    renderSetup(<Live />);
    const box = await screen.findByRole('searchbox', { name: 'Search groups' });
    expect(box).toHaveAttribute('id', 'pd-gsearch');
    expect(screen.getByText('8 of 8')).toBeInTheDocument();
    await userEvent.type(box, 'nextcloud');
    expect(screen.getByText('1 of 8')).toBeInTheDocument();
    expect(document.querySelectorAll('tr[data-group]')).toHaveLength(1);
    await userEvent.clear(box);
    await userEvent.type(box, 'JELLY');
    expect(screen.getByText('2 of 8')).toBeInTheDocument();
    await userEvent.clear(box);
    await userEvent.type(box, 'zz');
    expect(screen.getByText('No group matches.')).toBeInTheDocument();
  });

  it('No groups yet', async () => {
    serveSetup({}, { view: () => groupsDirectory({ groups: [] }) });
    renderSetup(<Live />);
    expect(await screen.findByText('No groups yet.')).toBeInTheDocument();
  });

  it('New group for admins: posts, opens its page; a refusal stays inline', async () => {
    // The page opens only once the directory was read again (it has the new group).
    let reads = 0;
    let readsAtPush = 0;
    const api = serveSetup(
      {
        'POST /api/directory/groups': async (req) => {
          const b = (await req.clone().json()) as { name: string };
          return b.name === 'users_x'
            ? new Response('group users_x exists', { status: 409, headers: { 'Content-Type': 'text/plain' } })
            : json({ status: 'created' });
        },
      },
      {
        view: () => {
          reads++;
          return groupsDirectory();
        },
      }
    );
    push.mockImplementation(() => {
      readsAtPush = reads;
    });
    const r = renderSetup(<Live />);
    const form = await waitFor(() => {
      const f = r.container.querySelector('form[data-form="new-group"]');
      if (!f) throw new Error('no form');
      return f as HTMLElement;
    });
    const name = within(form).getByLabelText('New group name');
    expect(name).toHaveAttribute('id', 'pd-ng-name');
    await userEvent.type(name, 'users_x');
    await userEvent.click(within(form).getByRole('button', { name: 'New group' }));
    const alert = await within(form).findByRole('alert');
    expect(alert).toHaveTextContent('group users_x exists');
    expect(name).toHaveValue('users_x');
    expect(document.querySelector('[data-sonner-toast]')).toBeNull();
    expect(push).not.toHaveBeenCalled();
    await userEvent.clear(name);
    await userEvent.type(name, 'users_y');
    const before = reads;
    await userEvent.click(within(form).getByRole('button', { name: 'New group' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/groups/?name=users_y'));
    expect(readsAtPush).toBeGreaterThan(before);
    expect(api.writes()).toEqual([
      { method: 'POST', path: '/api/directory/groups', body: { name: 'users_x' } },
      { method: 'POST', path: '/api/directory/groups', body: { name: 'users_y' } },
    ]);
    expect(await screen.findByText('Group users_y created')).toBeInTheDocument();
  });

  it('bob sees no form and the note', async () => {
    serveSetup({}, { session: bob(), view: () => groupsDirectory({ admin: false }) });
    const r = renderSetup(<Live />);
    expect(await screen.findByText('Admins manage groups. A group’s page shows who is in it.')).toBeInTheDocument();
    expect(r.container.querySelector('form[data-form="new-group"]')).toBeNull();
    // No Hub links for anyone else.
    expect(within(rowOf('family')).queryByRole('link', { name: /jellyfin/ })).toBeNull();
    expect(within(rowOf('family')).getByText(/jellyfin/)).toBeInTheDocument();
    expect((await axe(r.container, AXE)).violations).toEqual([]);
  });

  it('impersonation disables New group', async () => {
    serveSetup({}, { session: IMPERSONATING_SESSION(), view: () => groupsDirectory() });
    renderSetup(<Live />);
    const btn = await screen.findByRole('button', { name: 'New group' });
    expect(btn).toBeDisabled();
    expect(document.body).toHaveTextContent(READ_ONLY_REASON);
  });

  it('hostile names are text', async () => {
    const evil = 'x"><img src=x>';
    serveSetup({}, { view: () => groupsDirectory({ groups: [...GROUPS, group(evil, { used_by: ['<b>app</b>'] })] }) });
    const r = renderSetup(<Live />);
    const link = await screen.findByRole('link', { name: evil });
    expect(link).toHaveAttribute('href', '/groups/?name=' + encodeURIComponent(evil));
    expect(r.container.querySelector('img')).toBeNull();
    expect(r.container.querySelector('b')).toBeNull();
    expect(screen.getByText('<b>app</b>')).toBeInTheDocument();
  });

  it('phone: each row is a card that is one link', async () => {
    stubWide(false);
    serveSetup({}, { view: () => groupsDirectory() });
    const r = renderSetup(<Live />);
    await screen.findByRole('heading', { level: 1, name: 'Groups' });
    const card = r.container.querySelector('[data-group="family"]') as HTMLElement;
    const link = within(card).getByRole('link');
    expect(link).toHaveAttribute('href', '/groups/?name=family');
    expect(link).toHaveTextContent('4 people · gives access to jellyfin, mealie');
    expect((await axe(r.container, AXE)).violations).toEqual([]);
  });
});
