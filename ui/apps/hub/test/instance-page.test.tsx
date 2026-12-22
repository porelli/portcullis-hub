import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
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
  it('without an id renders <NotFound what="instance">', () => {
    render(<InstancePage />);
    expect(screen.getByRole('heading', { name: 'instance not found' })).toBeTruthy();
  });

  it('with an empty id renders <NotFound>', () => {
    search = '?id=';
    render(<InstancePage />);
    expect(screen.getByRole('heading', { name: 'instance not found' })).toBeTruthy();
  });

  it('with an id renders the instance placeholder', () => {
    search = '?id=nextcloud';
    render(<InstancePage />);
    expect(screen.queryByRole('heading', { name: 'instance not found' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'nextcloud' })).toBeTruthy();
    expect(document.querySelector('[data-upd-section]')).toBeNull();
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
    expect(await screen.findByRole('heading', { name: 'x' })).toBeTruthy();
    await waitFor(() => expect(document.querySelector('[data-upd-section] [data-upd-box] [data-upd-go]')).toBeTruthy());
    expect(screen.queryByText('Instance page is coming')).toBeNull();
  });

  it('the legacy hash #apps/x/updates redirects there', () => {
    expect(redirectLegacyHash({ hash: '#apps/x/updates', search: '' }, { app: 'hub' })).toBe(
      '/apps/instance/?id=x&tab=updates'
    );
  });
});
