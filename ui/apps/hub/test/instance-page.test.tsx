import { describe, it, expect, vi, afterEach } from 'vitest';
import { screen, cleanup, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { redirectLegacyHash } from '@portcullis/routes';
import InstancePage from '../app/apps/instance/page';
import { heldMajor, listOf } from '../components/updates/test-fixtures';
import { AXE_RULES, stubWide } from './test-render';
import { renderPage, servePage } from './instance-render';
import { json, makeSession, mockApi, renderWithSession } from '../../../packages/ui/test/session-fixture';

let search = '';
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(search),
  usePathname: () => '/apps/instance',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

afterEach(() => {
  cleanup();
  search = '';
  vi.unstubAllGlobals();
});

const q = (sel: string) => document.querySelector<HTMLElement>(sel);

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

  it('with an id renders the instance page in #tab-instance #instance-page', async () => {
    stubWide(true);
    search = '?id=nextcloud&tab=logs';
    servePage();
    const { container } = renderPage(<InstancePage />);
    expect(screen.queryByRole('heading', { name: 'instance not found' })).toBeNull();
    // Plan 2 Task 10b: the h1 is the display name, with the id under it.
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Nextcloud · Home' })).toBeTruthy());
    expect(screen.getByText('nextcloud', { selector: '.font-mono' })).toBeTruthy();
    expect(q('#tab-instance #instance-page [data-page-head]')).toBeTruthy();
    // ?tab= is read from the URL.
    await waitFor(() => expect(q('#tab-instance #instance-page [data-ipane="logs"]')).toBeTruthy());
    expect(q('[data-upd-section]')).toBeNull();
    // heading-order stays off while the Logs tab is a "built in Plan 3b" placeholder (Task 9).
    const results = await axe(container, {
      rules: { ...AXE_RULES.rules, 'heading-order': { enabled: false } },
    });
    expect(results.violations).toEqual([]);
  });

  it('/apps/instance/?id=x&tab=updates renders the card', async () => {
    search = '?id=nextcloud&tab=updates';
    stubWide(true);
    servePage({
      routes: {
        'GET /api/updates': () => json(listOf({ instance: 'nextcloud' })),
        'GET /api/instances/nextcloud/update': () => json(heldMajor({ instance: 'nextcloud' })),
      },
    });
    renderPage(<InstancePage />);
    // The h1 is the display name, with the id under it.
    expect(await screen.findByRole('heading', { level: 1, name: 'Nextcloud · Home' })).toBeTruthy();
    expect(screen.getByText('nextcloud', { selector: '.font-mono' })).toBeTruthy();
    await waitFor(() => expect(q('[data-ipane="updates"] [data-upd-section] [data-upd-box] [data-upd-go]')).toBeTruthy());
    expect(screen.queryByText(/This tab is built in Plan/)).toBeNull();
  });

  it('shows the id while loading and when API fails', async () => {
    search = '?id=nextcloud';
    mockApi({
      'GET /api/session': () => json(makeSession()),
      'GET /api/instances': () => {
        throw new Error('Network error');
      },
    });
    renderPage(<InstancePage />);
    // Wait for the session to load, then check the h1 shows the id
    await waitFor(() => expect(screen.getByRole('heading', { name: 'nextcloud' })).toBeTruthy());
    expect(screen.getByText('nextcloud', { selector: '.font-mono' })).toBeTruthy();
    // The id remains as the fallback after the API fails, with why.
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(screen.getByRole('heading', { name: 'nextcloud' })).toBeTruthy();
  });

  it('the legacy hash #apps/x/updates redirects there', () => {
    expect(redirectLegacyHash({ hash: '#apps/x/updates', search: '' }, { app: 'hub' })).toBe(
      '/apps/instance/?id=x&tab=updates'
    );
  });
});
