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

  it('with no old link, / opens Apps (entry replaced), as the old Hub did, and renders nothing', async () => {
    serve();
    const { container } = renderWithSession(<HomePage />);
    await vi.waitFor(() => expect(replaced).toEqual(['/apps/']));
    expect(container.querySelector('h1')).toBeNull();
    expect(screen.queryByText('Overview')).toBeNull();
  });

  it('/ keeps its query string on the way to Apps', async () => {
    history.replaceState(null, '', '/?filter=mail&x=a%20b');
    serve();
    renderWithSession(<HomePage />);
    await vi.waitFor(() => expect(replaced).toEqual(['/apps/?filter=mail&x=a%20b']));
  });

  it('an empty hash (/#) opens Apps too', async () => {
    history.replaceState(null, '', '/#');
    serve();
    renderWithSession(<HomePage />);
    await vi.waitFor(() => expect(replaced).toEqual(['/apps/']));
  });

  it('an old Hub link goes to its new route in this app (entry replaced)', async () => {
    history.replaceState(null, '', '/#apps/nextcloud/backups');
    serve();
    const { container } = renderWithSession(<HomePage />);
    await vi.waitFor(() => expect(replaced).toEqual(['/apps/instance/?id=nextcloud&tab=backups']));
    expect(container.querySelector('h1')).toBeNull();
  });

  it('never redirects while a fresh-auth ?code or state is in the URL (old link or not)', async () => {
    for (const url of ['/?code=c&state=s#apps', '/?code=c', '/?state=s']) {
      history.replaceState(null, '', url);
      serve();
      renderWithSession(<HomePage />);
      await act(async () => {});
      expect(replaced, url).toEqual([]);
      cleanup();
    }
  });

  it('an unknown hash opens Apps, as the old Hub did (its query kept, the hash dropped)', async () => {
    history.replaceState(null, '', '/?a=1#bogus');
    serve();
    renderWithSession(<HomePage />);
    await vi.waitFor(() => expect(replaced).toEqual(['/apps/?a=1']));
  });
});
