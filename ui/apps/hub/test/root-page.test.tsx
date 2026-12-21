import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import { screen, cleanup } from '@testing-library/react';
import HomePage from '../app/page';
import { json, makeSession, mockApi, renderWithSession } from '../../../packages/ui/test/session-fixture';

const replaced: string[] = [];
vi.mock('../app/navigate', () => ({
  replaceLocation: (url: string) => replaced.push(url),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(''),
}));

afterEach(() => {
  cleanup();
  replaced.length = 0;
  history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
});

function serve() {
  mockApi({
    'GET /api/session': () => json(makeSession({ people_url: 'https://people.example.test/' })),
  });
}

describe('the Hub root page', () => {
  it('an old #users… link goes to people.<domain> (same tab, entry replaced) and renders nothing', async () => {
    history.replaceState(null, '', '/#users/bob');
    serve();
    const { container } = renderWithSession(<HomePage />);
    await vi.waitFor(() => expect(replaced).toEqual(['https://people.example.test/people/?name=bob']));
    expect(container.querySelector('h1')).toBeNull();
  });

  it('a hash changed to an old link later redirects too', async () => {
    serve();
    renderWithSession(<HomePage />);
    await screen.findByRole('heading', { name: 'Overview' });
    await act(async () => {
      history.replaceState(null, '', '/#groups/admins');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(replaced).toEqual(['https://people.example.test/groups/?name=admins']);
  });

  it('an old Hub link goes to its new route in this app (entry replaced)', async () => {
    history.replaceState(null, '', '/#apps/nextcloud/backups');
    serve();
    const { container } = renderWithSession(<HomePage />);
    await vi.waitFor(() => expect(replaced).toEqual(['/apps/instance/?id=nextcloud&tab=backups']));
    expect(container.querySelector('h1')).toBeNull();
  });

  it('never redirects while a fresh-auth ?code is in the URL', async () => {
    history.replaceState(null, '', '/?code=c&state=s#apps');
    serve();
    renderWithSession(<HomePage />);
    await screen.findByRole('heading', { name: 'Overview' });
    expect(replaced).toEqual([]);
  });

  it('an unknown hash renders the page', async () => {
    history.replaceState(null, '', '/#bogus');
    serve();
    renderWithSession(<HomePage />);
    await screen.findByRole('heading', { name: 'Overview' });
    expect(replaced).toEqual([]);
  });
});
