import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { redirectLegacyHash } from '@portcullis/routes';
import { ConfirmProvider } from '@portcullis/ui';
import InstancePage from '../app/apps/instance/page';
import { OpProgressProvider } from '../components/op/op-progress-context';
import { heldMajor, listOf } from '../components/updates/test-fixtures';
import { json, makeSession, mockApi, renderWithSession } from '../../../packages/ui/test/session-fixture';

let search = '';
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(search),
  usePathname: () => '/apps/instance',
}));

afterEach(() => {
  cleanup();
  search = '';
  vi.unstubAllGlobals();
});

describe('/apps/instance', () => {
  it('without an id renders <NotFound what="instance">', async () => {
    mockApi({
      'GET /api/session': () => json(makeSession()),
    });
    renderWithSession(<InstancePage />);
    expect(await screen.findByRole('heading', { name: 'instance not found' })).toBeTruthy();
  });

  it('with an empty id renders <NotFound>', async () => {
    search = '?id=';
    mockApi({
      'GET /api/session': () => json(makeSession()),
    });
    renderWithSession(<InstancePage />);
    expect(await screen.findByRole('heading', { name: 'instance not found' })).toBeTruthy();
  });

  it('with an id renders the instance placeholder', async () => {
    search = '?id=nextcloud';
    mockApi({
      'GET /api/session': () => json(makeSession()),
      'GET /api/instances': () => json([{ id: 'nextcloud', name: 'Nextcloud', label: '', template: 'nextcloud' }]),
    });
    const { container } = renderWithSession(<InstancePage />);
    expect(screen.queryByRole('heading', { name: 'instance not found' })).toBeNull();
    // The h1 is the display name (Nextcloud), with the id under it.
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Nextcloud' })).toBeTruthy());
    expect(screen.getByText('nextcloud', { selector: '.font-mono' })).toBeTruthy();
    expect(document.querySelector('[data-upd-section]')).toBeNull();
    // Accessibility check (heading-order disabled: EmptyState has h3 after the page h1)
    const results = await axe(container, {
      rules: {
        'heading-order': { enabled: false },
      },
    });
    expect(results.violations).toEqual([]);
  });

  it('/apps/instance/?id=x&tab=updates renders the card', async () => {
    search = '?id=x&tab=updates';
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: true,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    mockApi({
      'GET /api/session': () => json(makeSession()),
      'GET /api/instances': () => json([{ id: 'x', name: 'App X', label: '', template: 'x' }]),
      'GET /api/updates': () => json(listOf({ instance: 'x' })),
      'GET /api/instances/x/update': () => json(heldMajor({ instance: 'x' })),
    });
    renderWithSession(
      <ConfirmProvider>
        <OpProgressProvider>
          <InstancePage />
        </OpProgressProvider>
      </ConfirmProvider>
    );
    // The h1 is the display name, with the id under it.
    expect(await screen.findByRole('heading', { name: 'App X' })).toBeTruthy();
    expect(screen.getByText('x', { selector: '.font-mono' })).toBeTruthy();
    await waitFor(() => expect(document.querySelector('[data-upd-section] [data-upd-box] [data-upd-go]')).toBeTruthy());
    expect(screen.queryByText('Instance page is coming')).toBeNull();
  });

  it('with an unknown id shows the id as fallback', async () => {
    search = '?id=unknown';
    mockApi({
      'GET /api/session': () => json(makeSession()),
      'GET /api/instances': () => json([{ id: 'nextcloud', name: 'Nextcloud' }]),
    });
    renderWithSession(<InstancePage />);
    // The h1 falls back to the id when the instance is not in the list
    await waitFor(() => expect(screen.getByRole('heading', { name: 'unknown' })).toBeTruthy());
    expect(screen.getByText('unknown', { selector: '.font-mono' })).toBeTruthy();
  });

  it('shows the id while loading and when API fails', async () => {
    search = '?id=nextcloud';
    mockApi({
      'GET /api/session': () => json(makeSession()),
      'GET /api/instances': () => {
        throw new Error('Network error');
      },
    });
    renderWithSession(<InstancePage />);
    // Wait for the session to load, then check the h1 shows the id
    await waitFor(() => expect(screen.getByRole('heading', { name: 'nextcloud' })).toBeTruthy());
    expect(screen.getByText('nextcloud', { selector: '.font-mono' })).toBeTruthy();
    // The id remains as the fallback even after the API fails
    await waitFor(() => expect(screen.getByRole('heading', { name: 'nextcloud' })).toBeTruthy());
  });

  it('the legacy hash #apps/x/updates redirects there', () => {
    expect(redirectLegacyHash({ hash: '#apps/x/updates', search: '' }, { app: 'hub' })).toBe(
      '/apps/instance/?id=x&tab=updates'
    );
  });
});
