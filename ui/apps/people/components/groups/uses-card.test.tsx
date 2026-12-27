/**
 * Plan 9c Task 6: Used by (the old usesHtml) and Delete group… (typed
 * name, the delete impact in words).
 */
import { describe, it, expect, afterEach, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { json } from '../../../../packages/ui/test/session-fixture';
import { AXE, IMPERSONATING_SESSION, renderSetup, serveSetup, stubWide } from '../../test/setup-harness';
import { NEXTCLOUD, groupsDirectory } from '../../test/groups-data';
import { LiveGroup, pageRoutes } from '../../test/groups-kit';

const push = vi.fn();
const replace = vi.fn();
vi.mock('next/navigation', () => ({
  usePathname: () => '/groups/',
  useRouter: () => ({ push, replace, prefetch: vi.fn() }),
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
  replace.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const card = () => screen.getByRole('region', { name: 'Used by' });
const del = () => document.querySelector('[data-act="gp-delete"]') as HTMLButtonElement;

describe('UsesCard', () => {
  it('apps, settings, permissions and SSH; the delete impact', async () => {
    serveSetup(pageRoutes(NEXTCLOUD), { view: () => groupsDirectory() });
    const r = renderSetup(<LiveGroup name={NEXTCLOUD} />);
    const h = await screen.findByRole('heading', { name: 'Used by' });
    expect(h.id).toBe('pd-gp-uses-h');
    await waitFor(() => expect(card().querySelector('ul.pd-uses')).not.toBeNull());
    const app = within(card()).getByRole('link', { name: 'Nextcloud · Family(opens the Hub in a new tab)' });
    expect(app).toHaveAttribute('href', 'https://hub.example.test/apps/instance/?id=nextcloud-family');
    expect(within(card()).getByText('access group')).toBeInTheDocument();
    const set = within(card()).getByRole('link', { name: /Nextcloud · Family › Default quota/ });
    expect(set).toHaveAttribute(
      'href',
      'https://hub.example.test/apps/instance/?id=nextcloud-family&tab=settings&opt=quota'
    );
    expect(set.closest('li')).toHaveTextContent(
      'Nextcloud · Family › Default quota(opens the Hub in a new tab): 50 GB group record'
    );
    const perm = card().querySelector('[data-act="goto-setup"]') as HTMLElement;
    expect(perm).toHaveTextContent('Help with sign-in');
    expect(perm.closest('li')).toHaveTextContent('delegated permission');
    await userEvent.click(perm);
    await waitFor(() => expect(push).toHaveBeenCalledWith('/setup/'));
    expect(card().querySelector('[data-gp-ssh]')).toHaveTextContent('SSH: lab');
    expect(card()).toHaveTextContent(
      `Deleting ${NEXTCLOUD} removes 7 memberships (they are signed out); the rule and its 3 entries; 1 app setting row naming it; the Help with sign-in permission (nobody holds it then); access through it to Nextcloud · Family; SSH access through it (lab; its grants then grant nothing).`
    );
    expect((await axe(r.container, AXE)).violations).toEqual([]);
  });

  it('nothing, an unreadable list, a built-in group', async () => {
    serveSetup(pageRoutes('kids'), { view: () => groupsDirectory() });
    renderSetup(<LiveGroup name="kids" />);
    expect(await within(await screen.findByRole('region', { name: 'Used by' })).findByText('Nothing uses this group.'));
    cleanup();

    serveSetup(
      pageRoutes('kids', { 'GET /api/directory/groups/kids/uses': () => json({ error: 'LLDAP is down' }, 503) }),
      { view: () => groupsDirectory() }
    );
    renderSetup(<LiveGroup name="kids" />);
    await screen.findByText('Can’t load what uses kids: LLDAP is down');
    expect(card()).toHaveTextContent('every app setting row and permission naming it');
    cleanup();

    serveSetup(pageRoutes('lldap_admin'), { view: () => groupsDirectory() });
    renderSetup(<LiveGroup name="lldap_admin" />);
    await screen.findByRole('heading', { name: 'Used by' });
    expect(del()).toBeNull();
  });

  it('Delete group is typed; wrong name keeps it off', async () => {
    const g = 'users_nextcloud-family';
    const s = serveSetup(pageRoutes(g, { [`DELETE /api/directory/groups/${g}`]: () => json({ applied: true }) }), {
      view: () => groupsDirectory(),
    });
    renderSetup(<LiveGroup name={g} />);
    await waitFor(() => expect(del()).toBeEnabled());
    expect(del().className).toMatch(/danger/);
    await userEvent.click(del());
    const dlg = await screen.findByRole('dialog', { name: `Delete ${g}?` });
    expect(dlg).toHaveTextContent('This can’t be undone.');
    const box = within(dlg).getByRole('textbox');
    const go = within(dlg).getByRole('button', { name: 'Delete group' });
    await userEvent.type(box, 'users_next');
    expect(go).toBeDisabled();
    await userEvent.clear(box);
    await userEvent.type(box, g);
    expect(go).toBeEnabled();
    await userEvent.click(go);
    await screen.findByText(`Deleted ${g}`);
    expect(replace).toHaveBeenCalledWith('/groups/');
    expect(s.writes()).toEqual([{ method: 'DELETE', path: `/api/directory/groups/${g}`, body: { confirm: g } }]);
  });

  it('a refused delete stays in the dialog and leaves nothing', async () => {
    serveSetup(
      pageRoutes('kids', {
        'DELETE /api/directory/groups/kids': () =>
          new Response('kids is used by jellyfin\n', { status: 409, headers: { 'Content-Type': 'text/plain' } }),
      }),
      { view: () => groupsDirectory() }
    );
    renderSetup(<LiveGroup name="kids" />);
    await waitFor(() => expect(del()).toBeEnabled());
    await userEvent.click(del());
    const dlg = await screen.findByRole('dialog', { name: 'Delete kids?' });
    await userEvent.type(within(dlg).getByRole('textbox'), 'kids');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Delete group' }));
    expect(await within(dlg).findByRole('alert')).toHaveTextContent('kids is used by jellyfin');
    expect(screen.queryByText('Deleted kids')).toBeNull();
    expect(replace).not.toHaveBeenCalled();
  });

  it('impersonation disables Delete group', async () => {
    serveSetup(pageRoutes('kids'), { session: IMPERSONATING_SESSION(), view: () => groupsDirectory() });
    renderSetup(<LiveGroup name="kids" />);
    await screen.findByText('Nothing uses this group.');
    expect(del()).toBeDisabled();
    expect(del()).toHaveAttribute('title', READ_ONLY_REASON);
  });
});
