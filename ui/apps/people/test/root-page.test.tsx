import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import { screen, cleanup } from '@testing-library/react';
import PeoplePage from '../app/page';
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

describe('the people root page', () => {
  it('an old #groups/<g> link goes to the group page here (entry replaced) and renders nothing', async () => {
    history.replaceState(null, '', '/#groups/admins');
    serve();
    const { container } = renderWithSession(<PeoplePage />);
    await vi.waitFor(() => expect(replaced).toEqual(['/groups/?name=admins']));
    expect(container.querySelector('h1')).toBeNull();
  });

  it('a hash changed to an old link later redirects too', async () => {
    serve();
    renderWithSession(<PeoplePage />);
    await screen.findByRole('heading', { name: 'People' });
    await act(async () => {
      history.replaceState(null, '', '/#users/bob?password');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(replaced).toEqual(['/people/?name=bob&action=password']);
  });

  it("an old Hub link isn't routed here: the page renders", async () => {
    history.replaceState(null, '', '/#apps/nextcloud');
    serve();
    renderWithSession(<PeoplePage />);
    await screen.findByRole('heading', { name: 'People' });
    expect(replaced).toEqual([]);
  });
});
