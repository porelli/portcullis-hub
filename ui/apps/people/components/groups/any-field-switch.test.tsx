/**
 * Plan 9c Task 6: the any-field switch (the old anyFieldHtml /
 * setAnyField; TestAnyFieldJS, TestAnyFieldOffConfirmJS): it asks both
 * ways, names who turning it off removes, and keeps its state until the
 * Hub answers.
 */
import { describe, it, expect, afterEach, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { json } from '../../../../packages/ui/test/session-fixture';
import { AXE, IMPERSONATING_SESSION, renderSetup, serveSetup, stubWide } from '../../test/setup-harness';
import { GROUPS, groupsDirectory } from '../../test/groups-data';
import { LiveGroup, pageRoutes, withGroup } from '../../test/groups-kit';
import { ANY_FIELD_LABEL, ANY_FIELD_WARN } from '../../lib/groups/impact';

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

const IMMICH = GROUPS.find((g) => g.name === 'admin_immich')!;
const sw = () => document.querySelector('[data-act="any-field"]') as HTMLButtonElement;

describe('AnyFieldSwitch', () => {
  it('turning on asks with the warning', async () => {
    const s = serveSetup(
      pageRoutes('admin_immich', {
        'PUT /api/directory/groups/admin_immich/allow-any-field': () => json({ applied: true }),
      }),
      { view: () => groupsDirectory() }
    );
    const r = renderSetup(<LiveGroup name="admin_immich" />);
    await screen.findByRole('heading', { level: 1 });
    expect(sw()).toHaveAttribute('role', 'switch');
    expect(sw()).toHaveAttribute('aria-checked', 'false');
    expect(sw()).toHaveAttribute('data-group', 'admin_immich');
    expect(sw()).toHaveAttribute('data-allow', 'true');
    expect(screen.getByRole('switch', { name: ANY_FIELD_LABEL })).toBe(sw());
    expect(screen.getByText(/Off: its rule may use only admin-only fields\./)).toBeInTheDocument();
    expect((await axe(r.container, AXE)).violations).toEqual([]);
    await userEvent.click(sw());
    let dlg = await screen.findByRole('dialog', { name: `Turn on “${ANY_FIELD_LABEL}” for admin_immich?` });
    expect(dlg).toHaveTextContent(ANY_FIELD_WARN);
    await userEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    expect(s.writes()).toEqual([]);
    expect(sw()).toHaveAttribute('aria-checked', 'false');
    await userEvent.click(sw());
    dlg = await screen.findByRole('dialog');
    const on = within(dlg).getByRole('button', { name: 'Turn on' });
    expect(on.className).toMatch(/danger/);
    await userEvent.click(on);
    await screen.findByText(`Turned on “${ANY_FIELD_LABEL}” for admin_immich`);
    expect(s.writes()).toEqual([
      { method: 'PUT', path: '/api/directory/groups/admin_immich/allow-any-field', body: { allow: true } },
    ]);
  });

  it('turning off names the removals', async () => {
    const on = {
      ...IMMICH,
      allow_any_field: true,
      members: ['alice', 'bob', 'carol', 'dana', 'erin', 'portcullis-hub'],
      exceptions: [{ user: 'erin', include: true, until: null, reason: 'helps' }],
      // gina's entry is over: it keeps nobody.
    };
    on.exceptions.push({ user: 'gina', include: true, until: null, reason: 'old', expired: true } as never);
    on.members.push('gina');
    const s = serveSetup(
      pageRoutes('admin_immich', {
        'PUT /api/directory/groups/admin_immich/allow-any-field': () => json({ applied: true }),
      }),
      { view: withGroup(on) }
    );
    renderSetup(<LiveGroup name="admin_immich" />);
    await screen.findByRole('heading', { level: 1 });
    expect(sw()).toHaveAttribute('aria-checked', 'true');
    expect(sw()).toHaveAttribute('data-allow', 'false');
    await userEvent.click(sw());
    const dlg = await screen.findByRole('dialog', { name: `Turn off “${ANY_FIELD_LABEL}” for admin_immich?` });
    expect(dlg).toHaveTextContent(
      'Turning this off removes 5 people the rule added from admin_immich (people you added by hand stay).'
    );
    await userEvent.click(within(dlg).getByRole('button', { name: 'Turn off and remove 5' }));
    await screen.findByText(`Turned off “${ANY_FIELD_LABEL}” for admin_immich`);
    await waitFor(() =>
      expect(s.writes()).toEqual([
        { method: 'PUT', path: '/api/directory/groups/admin_immich/allow-any-field', body: { allow: false } },
      ])
    );
  });

  it('impersonation disables the switch', async () => {
    serveSetup(pageRoutes('admin_immich'), { session: IMPERSONATING_SESSION(), view: () => groupsDirectory() });
    renderSetup(<LiveGroup name="admin_immich" />);
    await screen.findByRole('heading', { level: 1 });
    expect(sw()).toBeDisabled();
    expect(sw()).toHaveAttribute('title', READ_ONLY_REASON);
  });
});
