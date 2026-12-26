/**
 * Plan 9d Task 3: Setup's admin page: the service account note, the jump
 * links, both cards; while impersonating every write is disabled with the
 * reason and reads still work.
 */
import { describe, it, expect, afterEach, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { cleanup, screen, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { dirView } from '../../test/dir-fixture';
import { AXE, IMPERSONATING_SESSION, renderSetup, serveSetup, stubWide } from '../../test/setup-harness';
import { SetupPage } from './setup-page';

vi.mock('next/navigation', () => ({
  usePathname: () => '/setup/',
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

describe('SetupPage', () => {
  it('service account note, jump links, impersonation read-only', async () => {
    serveSetup();
    let r = renderSetup(<SetupPage />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Setup' })).toBeInTheDocument();
    expect(
      screen.getByText('Fields that describe people, and the permissions delegated to groups')
    ).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'On this page' });
    expect(within(nav).getByRole('link', { name: 'Fields' })).toHaveAttribute('href', '#pd-fields');
    expect(within(nav).getByRole('link', { name: 'Permissions' })).toHaveAttribute('href', '#pd-perms');
    const note = await screen.findByText((_, el) => !!el?.classList.contains('pd-service-account'));
    expect(note).toHaveTextContent(
      'Service account: portcullis-hub — used by the Hub to manage users and groups; it can’t sign in.'
    );
    expect(r.container.querySelector('#pd-fields')).not.toBeNull();
    expect(r.container.querySelector('#pd-perms')).not.toBeNull();
    expect((await axe(r.container, AXE)).violations).toEqual([]);
    cleanup();

    // No service user: no note.
    serveSetup({}, { view: () => dirView({ service_user: '' }) });
    r = renderSetup(<SetupPage />);
    await screen.findByRole('heading', { level: 2, name: 'Fields' });
    expect(r.container.querySelector('.pd-service-account')).toBeNull();
    cleanup();

    // Impersonating: everything shows, every write is off with the reason.
    const api = serveSetup({}, { session: IMPERSONATING_SESSION() });
    r = renderSetup(<SetupPage />);
    await screen.findByRole('heading', { level: 2, name: 'Fields' });
    const writes = [
      ...r.container.querySelectorAll<HTMLButtonElement>(
        'button[data-act="field-save"], button[data-act="field-delete"], button[data-act="perm-save"], button[data-act="field-new"]'
      ),
    ];
    expect(writes.length).toBe(5 + 5 + 5 + 1);
    for (const b of writes) expect(b).toBeDisabled();
    expect(screen.getAllByText(READ_ONLY_REASON).length).toBeGreaterThan(0);
    // Reads still work: the inputs are there with their values.
    expect(screen.getByRole('textbox', { name: 'Label of city' })).toHaveValue('City');
    expect(api.writes()).toEqual([]);
    expect((await axe(r.container, AXE)).violations).toEqual([]);
  });
});
