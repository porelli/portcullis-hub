/**
 * Plan 9c Task 5: Keep out… and Change end… (the mockup's keepout_dlg and
 * end_dlg): Cancel focused, the reason required, times in the Hub's zone,
 * the bodies sent, refusals in the dialog.
 */
import { describe, it, expect, afterEach, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { json } from '../../../../packages/ui/test/session-fixture';
import { AXE, adminSession, renderSetup, serveSetup, stubWide } from '../../test/setup-harness';
import { NEXTCLOUD, groupsDirectory } from '../../test/groups-data';
import { LiveGroup, pageRoutes } from '../../test/groups-kit';

vi.mock('next/navigation', () => ({
  usePathname: () => '/groups/',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

beforeAll(() => {
  process.env.__NEXT_TRAILING_SLASH = '1';
});
afterAll(() => {
  delete process.env.__NEXT_TRAILING_SLASH;
});
beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const act = (sel: string) => document.querySelector(sel) as HTMLElement;

describe('row dialogs', () => {
  it('Keep out needs a reason; sends the entry in the Hub zone', async () => {
    let status = 409;
    const s = serveSetup(
      pageRoutes(NEXTCLOUD, {
        [`POST /api/directory/groups/${NEXTCLOUD}/exceptions`]: () =>
          status === 200 ? json({ applied: true }) : json({ error: 'frank’s entry changed meanwhile' }, 409),
      }),
      { session: adminSession({ time_zone: 'Europe/Rome' }), view: () => groupsDirectory() }
    );
    const r = renderSetup(<LiveGroup name={NEXTCLOUD} />);
    await screen.findByRole('heading', { name: /People/ });
    await userEvent.click(act('[data-user="alice"] [data-act="gp-keepout"]'));
    const dlg = await screen.findByRole('dialog', { name: `Keep alice out of ${NEXTCLOUD}` });
    await waitFor(() => expect(document.activeElement).toBe(within(dlg).getByRole('button', { name: 'Cancel' })));
    expect(document.getElementById('pk-reason')).toHaveAttribute('maxlength', '500');
    expect(within(dlg).getByText(/your time: Europe\/Rome/)).toBeInTheDocument();
    expect(within(dlg).getByRole('button', { name: 'Keep out' })).toHaveAttribute('data-act', 'keepout-save');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Keep out' }));
    expect(within(dlg).getByRole('alert')).toHaveTextContent('Keeping someone out needs a reason.');
    expect(s.writes()).toEqual([]);
    await userEvent.type(document.getElementById('pk-reason') as HTMLElement, 'on leave');
    const until = document.getElementById('pk-until') as HTMLInputElement;
    await userEvent.type(until, '2030-01-31T18:00');
    expect((await axe(r.container.ownerDocument.body, AXE)).violations).toEqual([]);
    await userEvent.click(within(dlg).getByRole('button', { name: 'Keep out' }));
    expect(await within(dlg).findByRole('alert')).toHaveTextContent('frank’s entry changed meanwhile');
    status = 200;
    await userEvent.click(within(dlg).getByRole('button', { name: 'Keep out' }));
    await screen.findByText(`alice is kept out of ${NEXTCLOUD}`);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const body = { user: 'alice', include: false, reason: 'on leave', until: '2030-01-31T17:00:00Z' };
    expect(s.writes().map((w) => w.body)).toEqual([body, body]);
  });

  it('Change end: prefilled, No end, Set end needs a time', async () => {
    const s = serveSetup(
      pageRoutes('family', {
        'PUT /api/directory/groups/family/members/erin/expiry': () => json({ applied: true }),
      }),
      { view: () => groupsDirectory() }
    );
    renderSetup(<LiveGroup name="family" />);
    await screen.findByRole('heading', { name: /People \(4\)/ });
    await userEvent.click(act('[data-user="erin"] [data-act="gp-end"]'));
    let dlg = await screen.findByRole('dialog', { name: 'End of erin in family' });
    expect(dlg).toHaveTextContent('When erin’s membership ends.');
    expect(dlg).toHaveTextContent(/Now: .*2027/);
    const until = document.getElementById('pe-until') as HTMLInputElement;
    expect(until.value).toBe('2027-01-06T17:00');
    expect(within(dlg).getByRole('button', { name: 'Set end' })).toHaveAttribute('data-act', 'end-save');
    expect(within(dlg).getByRole('button', { name: 'No end' })).toHaveAttribute('data-act', 'end-clear');
    await userEvent.clear(until);
    await userEvent.click(within(dlg).getByRole('button', { name: 'Set end' }));
    expect(within(dlg).getByRole('alert')).toHaveTextContent('Pick a date and time first.');
    expect(s.writes()).toEqual([]);
    await userEvent.click(within(dlg).getByRole('button', { name: 'No end' }));
    await screen.findByText('erin has no end in family');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // Without a current end there is no No end.
    await userEvent.click(act('[data-user="dana"] [data-act="gp-end"]'));
    dlg = await screen.findByRole('dialog', { name: 'End of dana in family' });
    expect(dlg).toHaveTextContent('Now: no end.');
    expect(within(dlg).queryByRole('button', { name: 'No end' })).toBeNull();
    expect(s.writes()).toEqual([
      { method: 'PUT', path: '/api/directory/groups/family/members/erin/expiry', body: { until: null } },
    ]);
  });
});
