/**
 * Plan 9c Tasks 5–7: a group's page (the old groupPageHtml): the header,
 * the rule line with the suspended reason on the page, the admin actions,
 * an unknown name, names only for anyone else, the not-applied note,
 * History and Make manual.
 */
import { describe, it, expect, afterEach, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { json } from '../../../../packages/ui/test/session-fixture';
import { AXE, adminSession, renderSetup, serveSetup, stubWide } from '../../test/setup-harness';
import { ROLES } from '../../test/dir-fixture';
import { FAMILY_GROUP, NEXTCLOUD, NEXTCLOUD_GROUP, groupsDirectory } from '../../test/groups-data';
import { LiveGroup, pageRoutes, withGroup } from '../../test/groups-kit';
import { SUSPENDED_LINE } from './group-page';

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

const Live = LiveGroup;

describe('GroupPage', () => {
  it('rule group: header, rule, suspended reason on the page, actions', async () => {
    const suspended = { ...NEXTCLOUD_GROUP, rule_suspended: true };
    serveSetup(pageRoutes(NEXTCLOUD), { view: withGroup(suspended) });
    const r = renderSetup(<Live name={NEXTCLOUD} />);
    const h1 = await screen.findByRole('heading', { level: 1 });
    expect(h1).toHaveTextContent(NEXTCLOUD);
    expect(within(h1).getByText('rule-based')).toBeInTheDocument();
    const crumb = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(crumb).getByRole('link', { name: 'Groups' })).toHaveAttribute('href', '/groups/');
    expect(crumb).toHaveTextContent(`Groups › ${NEXTCLOUD}`);
    expect(screen.getByText(/^Gives access to/)).toBeInTheDocument();
    const rule = r.container.querySelector('.pd-gp-rule') as HTMLElement;
    expect(rule.querySelector('code')).toHaveTextContent('city = "Milan" or team in ("family")');
    expect(within(rule).getByText('suspended')).toBeInTheDocument();
    const line = screen.getByText(SUSPENDED_LINE);
    expect(line).not.toHaveAttribute('title');
    expect(r.container.querySelector('[title]')).toBeNull();
    expect(r.container.querySelector('[data-act="rule-open"]')).toHaveTextContent('Edit rule…');
    expect(r.container.querySelector('[data-act="make-manual"]')).toHaveTextContent('Make manual…');
    expect(r.container.querySelector('[data-act="convert-open"]')).toBeNull();
    expect(screen.getByRole('heading', { name: /People \(7\)/ })).toHaveAttribute('id', 'pd-gp-people');
    await screen.findByRole('heading', { name: 'Used by' });
    expect(screen.getByRole('heading', { name: 'History' })).toHaveAttribute('id', 'pd-gp-hist-h');
    // admin_immich-only switch: nextcloud has no boolean allow_any_field.
    expect(r.container.querySelector('[data-act="any-field"]')).toBeNull();
    expect((await axe(r.container, AXE)).violations).toEqual([]);
  });

  it('manual group offers Make rule-based; unknown name', async () => {
    serveSetup(pageRoutes('family'), { view: () => groupsDirectory() });
    const r = renderSetup(<Live name="family" />);
    await screen.findByRole('heading', { level: 1 });
    expect(screen.getByText(/people are added and removed here/)).toBeInTheDocument();
    expect(r.container.querySelector('[data-act="convert-open"]')).toHaveTextContent('Make rule-based…');
    expect(r.container.querySelector('[data-act="rule-open"]')).toBeNull();
    expect(r.container.querySelector('.pd-gp-rule')).toBeNull();
    cleanup();

    serveSetup({}, { view: () => groupsDirectory() });
    renderSetup(<Live name="</p><b>nope" />);
    expect(await screen.findByText(/There is no group named/)).toHaveTextContent(
      'There is no group named </p><b>nope.'
    );
    expect(screen.getByRole('link', { name: 'Back to Groups' })).toHaveAttribute('href', '/groups/');
    expect(document.querySelector('b')).toBeNull();
  });

  it('bob sees names only', async () => {
    const s = serveSetup(
      {},
      {
        session: adminSession({ user: 'bob', roles: ROLES.bob }),
        view: () => groupsDirectory({ admin: false, me: 'bob' }),
      }
    );
    const r = renderSetup(<Live name={NEXTCLOUD} />);
    await screen.findByRole('heading', { level: 1 });
    expect(r.container.querySelectorAll('tr[data-user]').length).toBeGreaterThan(0);
    expect(r.container.querySelector('dl[aria-label="Legend"]')).toBeNull();
    expect(r.container.querySelector('[data-act^="gp-"]')).toBeNull();
    expect(r.container.querySelector('[data-act="rule-open"]')).toBeNull();
    expect(r.container.querySelector('[data-act="pick-submit"]')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Used by' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'History' })).toBeNull();
    expect(r.container.querySelector('[data-gp-mail]')).toBeNull();
    // Nothing but the session and the directory is read.
    expect(s.sent.every((x) => x.path === '/api/session' || x.path === '/api/directory')).toBe(true);
  });

  it('a write not applied shows the note and no success toast', async () => {
    const s = serveSetup(
      {
        ...pageRoutes('family'),
        'DELETE /api/directory/groups/family/members/dana': () =>
          json({ applied: false, why: 'LLDAP didn’t answer', why_code: 'ldap_down' }),
      },
      { view: withGroup(FAMILY_GROUP) }
    );
    const r = renderSetup(<Live name="family" />);
    await screen.findByRole('heading', { level: 1 });
    await userEvent.click(r.container.querySelector('[data-act="gp-remove"][data-user="dana"]') as HTMLElement);
    const dlg = await screen.findByRole('dialog');
    expect(dlg).toHaveTextContent('Remove dana from family?');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Remove' }));
    const note = await waitFor(() => {
      const n = r.container.querySelector('[data-gp-applied]');
      if (!n) throw new Error('no note');
      return n;
    });
    expect(note).toHaveAttribute('role', 'status');
    expect(note).toHaveTextContent('Saved, not applied yet: LLDAP can’t be reached right now.');
    expect(s.writes()).toEqual([{ method: 'DELETE', path: '/api/directory/groups/family/members/dana', body: {} }]);
    expect(screen.queryByText(/Removed dana/)).toBeNull();
  });

  it('a batch add keeps the note when a later answer is applied', async () => {
    const s = serveSetup(
      {
        ...pageRoutes('family'),
        'POST /api/directory/groups/family/members': async (req) => {
          const b = (await req.json()) as { username: string };
          return b.username === 'carol'
            ? json({ applied: false, why: 'LLDAP didn’t answer', why_code: 'ldap_down' })
            : json({ applied: true });
        },
      },
      { view: withGroup(FAMILY_GROUP) }
    );
    const r = renderSetup(<Live name="family" />);
    await screen.findByRole('heading', { name: 'Add people' });
    for (const u of ['carol', 'frank']) {
      await userEvent.type(document.getElementById('pd-gp-pick') as HTMLElement, u);
      await userEvent.click(r.container.querySelector('[data-act="pick-add"]') as HTMLElement);
    }
    await userEvent.click(r.container.querySelector('[data-act="pick-submit"]') as HTMLElement);
    await waitFor(() => expect(s.writes()).toHaveLength(2));
    await waitFor(() =>
      expect(r.container.querySelector('[data-gp-applied]')).toHaveTextContent(
        'Saved, not applied yet: LLDAP can’t be reached right now.'
      )
    );
    expect(screen.queryByText(/^Added /)).toBeNull();
  });

  it("History reads the group's audit", async () => {
    const queries: string[] = [];
    serveSetup(
      {
        ...pageRoutes(NEXTCLOUD),
        'GET /api/directory/audit': (req) => {
          queries.push(new URL(req.url).search);
          return json([
            {
              time: '2026-12-21T18:02:00Z',
              actor: 'alice',
              action: 'group.exception',
              target: NEXTCLOUD,
              result: 'ok',
              kind: 'group.exception',
              group: NEXTCLOUD,
              subject: 'frank',
              include: false,
              op: 'add',
              reason: 'on leave',
            },
          ]);
        },
      },
      { view: () => groupsDirectory() }
    );
    const r = renderSetup(<Live name={NEXTCLOUD} />);
    const h = await screen.findByRole('heading', { name: 'History' });
    expect(h.id).toBe('pd-gp-hist-h');
    await waitFor(() => expect(r.container.querySelector('ol.hist li')).toHaveTextContent('kept frank out'));
    expect(queries[0]).toBe(`?group=${NEXTCLOUD}`);
    expect(r.container.querySelector('[data-act="gp-hist-reload"]')).not.toBeNull();
  });

  it('Make manual asks, then sends manual: true', async () => {
    const s = serveSetup(
      { ...pageRoutes(NEXTCLOUD), [`PUT /api/directory/groups/${NEXTCLOUD}/rule`]: () => json({ applied: true }) },
      { view: () => groupsDirectory() }
    );
    const r = renderSetup(<Live name={NEXTCLOUD} />);
    await screen.findByRole('heading', { level: 1 });
    await userEvent.click(r.container.querySelector('[data-act="make-manual"]') as HTMLElement);
    const dlg = await screen.findByRole('dialog');
    expect(dlg).toHaveTextContent(`Make ${NEXTCLOUD} manual?`);
    expect(dlg).toHaveTextContent('Its current members stay as they are');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    expect(s.writes()).toEqual([]);
    await userEvent.click(r.container.querySelector('[data-act="make-manual"]') as HTMLElement);
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Make manual' }));
    await screen.findByText(`${NEXTCLOUD} is now manual`);
    expect(s.writes()).toEqual([
      { method: 'PUT', path: `/api/directory/groups/${NEXTCLOUD}/rule`, body: { manual: true } },
    ]);
  });
});
