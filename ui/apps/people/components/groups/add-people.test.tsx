/**
 * Plan 9c Task 5: Add people with pending picks (the mockup's add_people;
 * the old pickAdd / pickSubmit / leaveOk): picks are only staged, as
 * "pending: press Add" chips, until Add (which names the count) sends them
 * one at a time; leaving with picks asks first, in the picks' own words.
 */
import { describe, it, expect, afterEach, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { useGuardedNavigate } from '@portcullis/ui';
import { json } from '../../../../packages/ui/test/session-fixture';
import { AXE, IMPERSONATING_SESSION, renderSetup, serveSetup, stubWide } from '../../test/setup-harness';
import { NEXTCLOUD, groupsDirectory } from '../../test/groups-data';
import { LiveGroup, pageRoutes } from '../../test/groups-kit';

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

function Away() {
  const go = useGuardedNavigate();
  return (
    <button type="button" onClick={() => void go('/')}>
      away
    </button>
  );
}

const pick = () => document.getElementById('pd-gp-pick') as HTMLInputElement;
const submit = () => document.querySelector('[data-act="pick-submit"]') as HTMLButtonElement;

async function stage(name: string) {
  await userEvent.type(pick(), name);
  await userEvent.click(document.querySelector('[data-act="pick-add"]') as HTMLElement);
}

describe('AddPeople', () => {
  it('picks stay pending until Add; Add names the count; leaving asks', async () => {
    const s = serveSetup(pageRoutes('family'), { view: () => groupsDirectory() });
    const r = renderSetup(
      <>
        <LiveGroup name="family" />
        <Away />
      </>
    );
    expect(await screen.findByRole('heading', { name: 'Add people' })).toHaveAttribute('id', 'pd-gp-add-h');
    expect(pick()).toHaveAttribute('data-on', 'pick-input');
    expect(submit()).toHaveTextContent(/^Add$/);
    // Already a member: not a candidate.
    await stage('dana');
    expect(screen.getByRole('alert')).toHaveTextContent(
      "dana can't be added here (unknown, protected or already added)."
    );
    await userEvent.clear(pick());
    await stage('carol');
    await stage('frank');
    const chips = r.container.querySelectorAll('.pd-pick-pending');
    expect(Array.from(chips).map((c) => c.querySelector('code')?.textContent)).toEqual(['carol', 'frank']);
    expect(within(chips[0] as HTMLElement).getByText('pending: press Add')).toBeInTheDocument();
    expect(submit()).toHaveTextContent('Add 2 people');
    expect(submit()).toHaveAttribute('aria-describedby', 'pd-gp-pending');
    expect(document.getElementById('pd-gp-pending')).toHaveAttribute('role', 'status');
    expect(document.getElementById('pd-gp-pending')).toHaveTextContent(
      '2 people are picked but not added yet: press Add 2 people.'
    );
    expect(s.writes()).toEqual([]);
    expect((await axe(r.container, AXE)).violations).toEqual([]);

    // Leaving asks, in the picks' words; Stay keeps them.
    await userEvent.click(screen.getByRole('button', { name: 'away' }));
    let dlg = await screen.findByRole('dialog', { name: 'Leave without adding carol, frank?' });
    expect(dlg).toHaveTextContent('carol, frank are picked but not added to family yet.');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Stay' }));
    expect(push).not.toHaveBeenCalled();
    expect(r.container.querySelectorAll('.pd-pick-pending')).toHaveLength(2);

    // A chip's ✕ drops it.
    expect(screen.getByRole('button', { name: 'Don’t add carol' })).toHaveAttribute('data-act', 'pick-remove');
    await userEvent.click(screen.getByRole('button', { name: 'Don’t add carol' }));
    expect(submit()).toHaveTextContent('Add 1 person');
    await userEvent.click(screen.getByRole('button', { name: 'away' }));
    dlg = await screen.findByRole('dialog', { name: 'Leave without adding frank?' });
    await userEvent.click(within(dlg).getByRole('button', { name: 'Leave without adding' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/'));
  });

  it('a rule group needs a reason; Add sends one at a time; a failure stays', async () => {
    const s = serveSetup(
      pageRoutes(NEXTCLOUD, {
        [`POST /api/directory/groups/${NEXTCLOUD}/members`]: async (req) => {
          const b = (await req.json()) as { username: string };
          return b.username === 'dana' ? json({ error: 'dana is disabled' }, 409) : json({ applied: true });
        },
      }),
      { view: () => groupsDirectory() }
    );
    const r = renderSetup(<LiveGroup name={NEXTCLOUD} pick="gina" />);
    await screen.findByRole('heading', { name: 'Add people' });
    // ?pick= stages the first pick; the chip says whether they match.
    const gina = r.container.querySelector('.pd-pick-pending') as HTMLElement;
    expect(gina).toHaveTextContent('gina');
    expect(gina).toHaveTextContent('already matches the rule');
    await stage('dana');
    expect(screen.getByText('doesn’t match the rule')).toBeInTheDocument();
    await userEvent.click(submit());
    expect(screen.getByRole('alert')).toHaveTextContent(`${NEXTCLOUD} is rule-based: adding by hand needs a reason`);
    expect(document.activeElement).toBe(document.getElementById('pd-gp-reason'));
    expect(document.getElementById('pd-gp-reason')).toHaveAttribute('data-on', 'pick-reason');
    expect(document.getElementById('pd-gp-until')).toHaveAttribute('data-on', 'pick-until');
    expect(s.writes()).toEqual([]);
    await userEvent.type(document.getElementById('pd-gp-reason') as HTMLElement, 'covers the photos');
    await userEvent.type(document.getElementById('pd-gp-until') as HTMLElement, '2030-01-31T18:00');
    await userEvent.click(submit());
    await screen.findByText('Added 1 of 2.');
    expect(s.writes()).toEqual([
      {
        method: 'POST',
        path: `/api/directory/groups/${NEXTCLOUD}/members`,
        body: { username: 'gina', until: '2030-01-31T18:00:00Z', reason: 'covers the photos' },
      },
      {
        method: 'POST',
        path: `/api/directory/groups/${NEXTCLOUD}/members`,
        body: { username: 'dana', until: '2030-01-31T18:00:00Z', reason: 'covers the photos' },
      },
    ]);
    // The failed pick stays, with its reason.
    expect(Array.from(r.container.querySelectorAll('.pd-pick-pending')).map((c) => c.textContent)).toEqual([
      expect.stringContaining('dana'),
    ]);
    expect(screen.getByText('dana: dana is disabled')).toBeInTheDocument();
  });

  it('the administrators group asks first; impersonation disables Add', async () => {
    const s = serveSetup(
      pageRoutes('lldap_admin', {
        'POST /api/directory/groups/lldap_admin/members': () => json({ applied: true }),
      }),
      { view: () => groupsDirectory() }
    );
    renderSetup(<LiveGroup name="lldap_admin" />);
    await screen.findByRole('heading', { name: 'Add people' });
    expect(document.getElementById('pd-gp-until')).toBeNull();
    expect(document.getElementById('pd-gp-reason')).toBeNull();
    await stage('bob');
    await userEvent.click(submit());
    const dlg = await screen.findByRole('dialog', { name: 'Make bob an administrator (lldap_admin)?' });
    expect(dlg).toHaveTextContent('Administrators can no longer be invited from people.example.org');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    expect(s.writes()).toEqual([]);
    await userEvent.click(submit());
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Make administrator' })
    );
    await screen.findByText('Added bob to lldap_admin');
    expect(s.writes()).toEqual([
      { method: 'POST', path: '/api/directory/groups/lldap_admin/members', body: { username: 'bob' } },
    ]);
    cleanup();

    serveSetup(pageRoutes('family'), { session: IMPERSONATING_SESSION(), view: () => groupsDirectory() });
    renderSetup(<LiveGroup name="family" />);
    await screen.findByRole('heading', { name: 'Add people' });
    expect(submit()).toBeDisabled();
  });
});
