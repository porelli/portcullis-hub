/**
 * A refused reload on the People list: the reason, never the directory-off
 * card (which retries). A file of its own: the client's refusal is final for
 * the page (the module's state).
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { PeopleList } from './people-list';
import { renderPeople, serve, stubWide } from '../../test/render-people';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(''),
}));

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe('<PeopleList> after a refused reload', () => {
  it('shows the reason and no directory retry', async () => {
    sessionStorage.setItem('pc-session-lost-reload', String(Date.now()));
    serve('alice', {
      'GET /api/directory': () => new Response('<html>sign in</html>', { headers: { 'Content-Type': 'text/html' } }),
    });
    renderPeople(<PeopleList />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/reloading didn.t help/);
    expect(screen.queryByText('The directory is temporarily unavailable')).toBeNull();
  });
});
