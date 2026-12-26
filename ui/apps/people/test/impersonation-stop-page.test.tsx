import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import StopPage from '../app/impersonation/stop/page';
import { PeopleShell } from '../app/people-shell';
import { QueryClientProvider } from '@tanstack/react-query';
import { SessionProvider } from '@portcullis/ui';
import { makeSession, mockApi, json, newQueryClient, IMPERSONATING } from '../../../packages/ui/test/session-fixture';

/** The page as the app mounts it: SessionProvider ungated (the Stop page handles no session itself). */
const renderWithSession = (ui: React.ReactElement) =>
  render(
    <QueryClientProvider client={newQueryClient()}>
      <SessionProvider ungated>{ui}</SessionProvider>
    </QueryClientProvider>
  );

let pathname = '/impersonation/stop/';
vi.mock('next/navigation', () => ({
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(''),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  pathname = '/impersonation/stop/';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.querySelectorAll('form[data-imp-signout]').forEach((f) => f.remove());
  document.querySelectorAll('meta[data-imp-referrer]').forEach((m) => m.remove());
});

const AXE = { rules: { 'color-contrast': { enabled: false } } };
const PEOPLE = { listener: 'people' as const, domain: 'example.org' };
const SIGNED_IN_AS_BOB = makeSession({ ...PEOPLE, impersonation: IMPERSONATING });

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

const body = () => document.querySelector<HTMLElement>('main#imp-stop [data-imp-stop-body]')!;
const status = () => body().querySelector('[data-imp-stop-status]');

function stubPhone() {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  );
}

describe('people /impersonation/stop (the Hub banner links here)', () => {
  it('every state', async () => {
    // TestStopPage.
    const submit = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {});

    // checking → failed → Try again (checking) → stop.
    let read = deferred<Response>();
    const fetchMock = mockApi({ 'GET /api/session': () => read.promise });
    const { baseElement, unmount } = renderWithSession(<StopPage />);
    expect(await screen.findByRole('heading', { name: 'Stop signing in as someone else' })).toBeInTheDocument();
    expect(body().closest('main#imp-stop')).toBeTruthy();
    expect(body()).toHaveAttribute('data-domain', '');
    expect(body()).toHaveTextContent('Checking…');
    // No shell: no header, nav or banner.
    expect(screen.queryByRole('banner')).toBeNull();
    expect(document.getElementById('pc-imp-banner')).toBeNull();

    read.resolve(json({ error: 'the Hub didn’t answer' }, 502));
    expect(
      await screen.findByText(
        'Couldn’t check whether this browser is signed in as someone else: the Hub didn’t answer.'
      )
    ).toBeInTheDocument();
    const retry = screen.getByRole('button', { name: 'Try again' });
    expect(retry).toHaveAttribute('data-imp-act', 'retry');
    expect((await axe(baseElement, AXE)).violations).toEqual([]);

    read = deferred<Response>();
    await userEvent.click(retry);
    expect(await screen.findByText('Checking…')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // stop.
    let answer = deferred<Response>();
    mockApi({
      'GET /api/session': () => json(SIGNED_IN_AS_BOB),
      'POST /api/me/impersonation/stop': () => answer.promise,
    });
    read.resolve(json(SIGNED_IN_AS_BOB));
    const stop = await screen.findByRole('button', { name: 'Stop signing in as bob' });
    expect(stop).toHaveAttribute('data-imp-act', 'stop-page');
    expect(body()).toHaveAttribute('data-domain', 'example.org');
    expect(body()).toHaveTextContent(
      'You are signed in as bob (by root-admin), reason “checking quota”. Stopping signs this browser out; then sign in again as yourself.'
    );
    expect(within(body()).getByText('bob', { selector: 'b' })).toBeInTheDocument();
    expect(status()).toHaveTextContent(/^$/);
    expect((await axe(baseElement, AXE)).violations).toEqual([]);

    // stopping: the button off with a spinner, "Stopping…".
    await userEvent.click(stop);
    expect(stop).toBeDisabled();
    expect(stop.querySelector('svg.animate-spin')).not.toBeNull();
    expect(status()).toHaveTextContent('Stopping…');

    // A failed stop: the reason, try again.
    answer.resolve(json({ error: 'the Hub is busy' }, 500));
    await waitFor(() => expect(status()).toHaveTextContent('Couldn’t stop: the Hub is busy. Try again.'));
    expect(stop).toBeEnabled();

    // ended: the stop answered 404.
    answer = deferred<Response>();
    await userEvent.click(stop);
    answer.resolve(json({ error: 'not found' }, 404));
    await waitFor(() => expect(status()).toHaveTextContent('This session has already ended.'));
    expect(screen.queryByRole('button', { name: 'Stop signing in as bob' })).toBeNull();
    const portal = screen.getByRole('link', { name: 'Back to the portal' });
    expect(portal).toHaveAttribute('href', 'https://example.org/');
    expect(portal).toHaveAttribute('data-site', 'portal');
    expect(submit).not.toHaveBeenCalled();
    unmount();

    // stop → sign_out posted.
    mockApi({
      'GET /api/session': () => json(SIGNED_IN_AS_BOB),
      'POST /api/me/impersonation/stop': () => json({ sign_out: 'https://auth.example.org/oauth2/sign_out' }),
    });
    const second = renderWithSession(<StopPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Stop signing in as bob' }));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(document.querySelector('form[data-imp-signout]')).toHaveAttribute(
      'action',
      'https://auth.example.org/oauth2/sign_out'
    );
    second.unmount();

    // nothing.
    mockApi({ 'GET /api/session': () => json(makeSession(PEOPLE)) });
    const third = renderWithSession(<StopPage />);
    const nothing = await waitFor(() => {
      const el = body().querySelector('[data-imp-nothing]');
      expect(el).not.toBeNull();
      return el!;
    });
    expect(nothing.textContent).toBe('Nothing to stop: this browser isn’t signed in as someone else.');
    expect(screen.getByRole('link', { name: 'Back to the portal' })).toHaveAttribute('href', 'https://example.org/');
    expect(screen.queryByRole('button')).toBeNull();
    expect((await axe(third.baseElement, AXE)).violations).toEqual([]);
    third.unmount();

    // A domain that isn't a plain host name gives no portal link.
    mockApi({ 'GET /api/session': () => json(makeSession({ ...PEOPLE, domain: 'evil.example/x' })) });
    renderWithSession(<StopPage />);
    await screen.findByText('Nothing to stop: this browser isn’t signed in as someone else.');
    expect(body()).toHaveAttribute('data-domain', 'evil.example/x');
    expect(screen.queryByRole('link', { name: 'Back to the portal' })).toBeNull();
  });

  it('hostile values are text', async () => {
    mockApi({
      'GET /api/session': () =>
        json(
          makeSession({
            ...PEOPLE,
            impersonation: {
              ...IMPERSONATING,
              target: '<img src=x>',
              admin: '<b id="adm">x</b>',
              reason: '“</p><script>alert(1)</script>',
            },
          })
        ),
    });
    renderWithSession(<StopPage />);
    expect(await screen.findByRole('button', { name: 'Stop signing in as <img src=x>' })).toBeInTheDocument();
    expect(body()).toHaveTextContent(
      'You are signed in as <img src=x> (by <b id="adm">x</b>), reason ““</p><script>alert(1)</script>”.'
    );
    expect(document.querySelector('img')).toBeNull();
    expect(document.body.querySelector('script')).toBeNull();
    expect(document.getElementById('adm')).toBeNull();
  });

  it('an empty reason drops the reason; a stop with nothing to post leaves no “Stopping…”', async () => {
    const submit = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {});
    const answer = deferred<Response>();
    mockApi({
      'GET /api/session': () => json(makeSession({ ...PEOPLE, impersonation: { ...IMPERSONATING, reason: '' } })),
      'POST /api/me/impersonation/stop': () => answer.promise,
    });
    renderWithSession(<StopPage />);
    const stop = await screen.findByRole('button', { name: 'Stop signing in as bob' });
    expect(body()).toHaveTextContent(
      'You are signed in as bob (by root-admin). Stopping signs this browser out; then sign in again as yourself.'
    );
    expect(body()).not.toHaveTextContent('reason');

    // Stopped, but the sign_out isn't https: nothing posted, the button back on, no stale "Stopping…".
    await userEvent.click(stop);
    expect(status()).toHaveTextContent('Stopping…');
    answer.resolve(json({ sign_out: 'javascript:alert(1)' }));
    await waitFor(() => expect(stop).toBeEnabled());
    expect(status()!.textContent).toBe('');
    expect(submit).not.toHaveBeenCalled();
  });

  it('in the app: the Stop page has no shell and no banner; other pages have the banner, also when the session read fails', async () => {
    stubPhone();
    mockApi({ 'GET /api/session': () => json(SIGNED_IN_AS_BOB) });
    const { unmount } = render(
      <PeopleShell>
        <StopPage />
      </PeopleShell>
    );
    expect(await screen.findByRole('button', { name: 'Stop signing in as bob' })).toBeInTheDocument();
    expect(document.getElementById('pc-imp-banner')).toBeNull();
    expect(document.getElementById('site-nav')).toBeNull();
    unmount();

    // The Stop page's failed state renders inside the app (SessionProvider doesn't gate it).
    mockApi({ 'GET /api/session': () => json({ error: 'the Hub is busy' }, 500) });
    const failed = render(
      <PeopleShell>
        <StopPage />
      </PeopleShell>
    );
    expect(await screen.findByRole('button', { name: 'Try again' })).toHaveAttribute('data-imp-act', 'retry');
    expect(screen.queryByText(/Couldn't load your session/)).toBeNull();
    expect(document.getElementById('pc-imp-banner')).toBeNull();
    failed.unmount();

    // Another page: the banner above the shell.
    pathname = '/groups/';
    mockApi({ 'GET /api/session': () => json(SIGNED_IN_AS_BOB) });
    const page = render(
      <PeopleShell>
        <p>groups</p>
      </PeopleShell>
    );
    await screen.findByText('groups');
    const banner = document.getElementById('pc-imp-banner')!;
    expect(banner).not.toBeNull();
    expect(
      banner.compareDocumentPosition(document.getElementById('site-nav')!) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    page.unmount();

    // The session read failed: the unknown banner above the shell's error.
    mockApi({ 'GET /api/session': () => json({ error: 'the Hub is busy' }, 500) });
    render(
      <PeopleShell>
        <p>groups</p>
      </PeopleShell>
    );
    const error = await screen.findByText(/Couldn't load your session/);
    const unknown = document.getElementById('pc-imp-banner')!;
    expect(unknown).toHaveTextContent('Couldn’t check whether you’re signed in as someone else — Stop');
    expect(within(unknown).getByRole('link', { name: 'Stop' })).toHaveAttribute('href', '/impersonation/stop/');
    expect(unknown.compareDocumentPosition(error) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByText('groups')).toBeNull();
  });
});
