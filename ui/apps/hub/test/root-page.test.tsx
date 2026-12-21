import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import { screen, cleanup } from '@testing-library/react';
import HomePage from '../app/page';
import { peopleRedirect } from '../app/legacy-redirect';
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

describe('peopleRedirect (the old Users & Groups deep links)', () => {
  it.each([
    ['users', ''],
    ['users?create', '#invite'],
    ['users?create&username=bob&email=b%40x', '#invite?username=bob&email=b%40x'],
    ['users/bob', '#people/bob'],
    ['users/b%C3%B6b', '#people/b%C3%B6b'],
    ['users/bob?password', '#users/bob?password'],
    ['users/bob?invite', '#users/bob?invite'],
    ['users/%E0%A4%A', ''],
    ['groups', '#groups'],
    ['groups/admins', '#groups/admins'],
    ['people/bob', '#people/bob'],
  ])('#%s → people.<domain>/%s', (hash, frag) => {
    expect(peopleRedirect(hash)).toBe(frag);
  });

  it.each(['', 'apps', 'settings/network', 'usersx', 'groupsx', 'people', 'users/bob?other'])('#%s is not one', (hash) => {
    expect(peopleRedirect(hash)).toBeNull();
  });
});

describe('the Hub root page', () => {
  it('an old #users… link goes to people.<domain> (same tab, entry replaced) and renders nothing', async () => {
    history.replaceState(null, '', '/#users/bob');
    serve();
    const { container } = renderWithSession(<HomePage />);
    await vi.waitFor(() => expect(replaced).toEqual(['https://people.example.test/#people/bob']));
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
    expect(replaced).toEqual(['https://people.example.test/#groups/admins']);
  });

  it('any other hash renders the page', async () => {
    history.replaceState(null, '', '/#settings');
    serve();
    renderWithSession(<HomePage />);
    await screen.findByRole('heading', { name: 'Overview' });
    expect(replaced).toEqual([]);
  });
});
