/**
 * Plan 9c Task 5: a group's People (the mockup's RROWS and manual rows):
 * each row's state as an icon plus a word, the legend, every row action
 * with its old hook (also on a phone), Remove… and Let back in… asking
 * first, the empty lines, and impersonation disabling the writes.
 */
import { describe, it, expect, afterEach, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { json } from '../../../../packages/ui/test/session-fixture';
import { AXE, IMPERSONATING_SESSION, renderSetup, serveSetup, stubWide } from '../../test/setup-harness';
import { NEXTCLOUD, NEXTCLOUD_GROUP, group, groupsDirectory } from '../../test/groups-data';
import { LiveGroup, pageRoutes, withGroup } from '../../test/groups-kit';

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

const row = (u: string) => document.querySelector(`[data-user="${u}"]:is(tr, li)`) as HTMLElement;
const acts = (u: string) =>
  Array.from(row(u).querySelectorAll('[data-act^="gp-"]')).map((b) => b.getAttribute('data-act'));

describe('PeopleCard', () => {
  it('rule group: marks in words, state, notes and actions; the legend', async () => {
    serveSetup(pageRoutes(NEXTCLOUD), { view: () => groupsDirectory() });
    const r = renderSetup(<LiveGroup name={NEXTCLOUD} />);
    await screen.findByRole('heading', { name: /People \(7\)/ });
    expect(r.container.querySelector('table.pd-gp-people')).not.toBeNull();
    expect(within(row('alice')).getByText('matches the rule')).toBeInTheDocument();
    expect(acts('alice')).toEqual(['gp-keepout']);
    expect(within(row('carol')).getByText('added by hand')).toBeInTheDocument();
    expect(row('carol').querySelector('.pd-gp-state')).toHaveTextContent(/^until .+ · “helps with the family photos”$/);
    expect(acts('carol')).toEqual(['gp-end', 'gp-remove']);
    expect(within(row('erin')).getByText('keeps access if they stop matching')).toBeInTheDocument();
    expect(within(row('frank')).getByText('kept out')).toBeInTheDocument();
    expect(within(row('frank')).getByText('still in until the next sync')).toBeInTheDocument();
    expect(acts('frank')).toEqual(['gp-letin']);
    expect(within(row('gina')).getByText('joins at the next sync')).toBeInTheDocument();
    expect(within(row('oldsam')).getByText('leaves at the next sync')).toBeInTheDocument();
    expect(within(row('portcullis-hub')).getByText('the rules leave it as it is')).toBeInTheDocument();
    expect(acts('portcullis-hub')).toEqual([]);
    // Every action names its group and person.
    const keep = row('alice').querySelector('[data-act="gp-keepout"]') as HTMLElement;
    expect(keep).toHaveAttribute('data-group', NEXTCLOUD);
    expect(keep).toHaveAttribute('data-user', 'alice');
    // Each person links to their page.
    expect(within(row('alice')).getByRole('link', { name: 'alice' })).toHaveAttribute('data-act', 'open-user');
    // The legend: the five marks, icon and word.
    const legend = r.container.querySelector('dl[aria-label="Legend"]') as HTMLElement;
    expect(legend.querySelectorAll('dt')).toHaveLength(5);
    expect((await axe(r.container, AXE)).violations).toEqual([]);
  });

  it('phone: the same rows as cards, every action visible', async () => {
    stubWide(false);
    serveSetup(pageRoutes(NEXTCLOUD), { view: () => groupsDirectory() });
    const r = renderSetup(<LiveGroup name={NEXTCLOUD} />);
    await screen.findByRole('heading', { name: /People \(7\)/ });
    expect(r.container.querySelector('table.pd-gp-people')).toBeNull();
    expect(r.container.querySelector('ul.pd-gp-people')).not.toBeNull();
    expect(acts('carol')).toEqual(['gp-end', 'gp-remove']);
    expect(acts('frank')).toEqual(['gp-letin']);
    expect((await axe(r.container, AXE)).violations).toEqual([]);
  });

  it('Remove asks with the entry words; Let back in asks; both send DELETE', async () => {
    const s = serveSetup(
      pageRoutes(NEXTCLOUD, {
        [`DELETE /api/directory/groups/${NEXTCLOUD}/members/carol`]: () => json({ applied: true }),
        [`DELETE /api/directory/groups/${NEXTCLOUD}/exceptions/frank`]: () => json({ applied: true }),
      }),
      { view: () => groupsDirectory() }
    );
    renderSetup(<LiveGroup name={NEXTCLOUD} />);
    await screen.findByRole('heading', { name: /People \(7\)/ });
    await userEvent.click(row('carol').querySelector('[data-act="gp-remove"]') as HTMLElement);
    let dlg = await screen.findByRole('dialog');
    expect(dlg).toHaveTextContent('Remove carol’s added-by-hand entry?');
    expect(dlg).toHaveTextContent(`carol stays in ${NEXTCLOUD} only while they match the rule.`);
    await userEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    expect(s.writes()).toEqual([]);
    await userEvent.click(row('carol').querySelector('[data-act="gp-remove"]') as HTMLElement);
    dlg = await screen.findByRole('dialog');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Remove the entry' }));
    await screen.findByText(`Removed carol’s entry in ${NEXTCLOUD}`);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await userEvent.click(row('frank').querySelector('[data-act="gp-letin"]') as HTMLElement);
    dlg = await screen.findByRole('dialog');
    expect(dlg).toHaveTextContent(`Let frank back into ${NEXTCLOUD}?`);
    expect(dlg).toHaveTextContent('The kept-out entry goes and the rule decides again.');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Let back in' }));
    await screen.findByText(`frank is let back into ${NEXTCLOUD}`);
    expect(s.writes()).toEqual([
      { method: 'DELETE', path: `/api/directory/groups/${NEXTCLOUD}/members/carol`, body: {} },
      { method: 'DELETE', path: `/api/directory/groups/${NEXTCLOUD}/exceptions/frank`, body: {} },
    ]);
  });

  it('a refusal stays in the dialog', async () => {
    serveSetup(
      pageRoutes('family', {
        'DELETE /api/directory/groups/family/members/dana': () => json({ error: 'LLDAP is read-only' }, 409),
      }),
      { view: () => groupsDirectory() }
    );
    renderSetup(<LiveGroup name="family" />);
    await screen.findByRole('heading', { name: /People \(4\)/ });
    await userEvent.click(row('dana').querySelector('[data-act="gp-remove"]') as HTMLElement);
    const dlg = await screen.findByRole('dialog');
    expect(dlg).toHaveTextContent('dana loses jellyfin and mealie at once.');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Remove' }));
    expect(await within(dlg).findByRole('alert')).toHaveTextContent('LLDAP is read-only');
  });

  it('empty lines; impersonation disables every row action', async () => {
    serveSetup(pageRoutes('nobody'), {
      view: withGroup(group('kids', { members: [] })),
    });
    renderSetup(<LiveGroup name="kids" />);
    expect(await screen.findByText('No members.')).toBeInTheDocument();
    cleanup();

    serveSetup(pageRoutes('office_milan'), {
      view: withGroup(
        group('office_milan', { rule: { text: 'office = "x"', expr: { op: 'is', field: 'office', values: ['x'] } } })
      ),
    });
    renderSetup(<LiveGroup name="office_milan" />);
    expect(await screen.findByText('Nobody matches yet.')).toBeInTheDocument();
    cleanup();

    serveSetup(pageRoutes(NEXTCLOUD), { session: IMPERSONATING_SESSION(), view: withGroup(NEXTCLOUD_GROUP) });
    renderSetup(<LiveGroup name={NEXTCLOUD} />);
    await screen.findByRole('heading', { name: /People \(7\)/ });
    const buttons = Array.from(document.querySelectorAll('[data-act^="gp-"]:not([data-act="gp-hist-reload"])'));
    expect(buttons.length).toBeGreaterThan(0);
    for (const b of buttons) {
      expect(b).toBeDisabled();
      expect(b).toHaveAttribute('title', READ_ONLY_REASON);
    }
  });
});
