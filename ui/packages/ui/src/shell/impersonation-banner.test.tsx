import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { SessionLostError } from '@portcullis/api';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import { axe } from 'vitest-axe';
import { ImpersonationBanner, bannerText } from './impersonation-banner';
import { localHHMM } from './banner-parts';
import { SessionProvider } from './session';
import { AppProviders } from './providers';
import {
  makeSession,
  mockApi,
  json,
  newQueryClient,
  renderWithSession,
  IMPERSONATING,
} from '../../test/session-fixture';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.querySelectorAll('form[data-imp-signout]').forEach((f) => f.remove());
  document.querySelectorAll('meta[data-imp-referrer]').forEach((m) => m.remove());
});

const AXE = { rules: { 'color-contrast': { enabled: false } } };
const MIN = 60_000;

/** The people app's layout: the banner outside SessionProvider's gate, the page inside it. */
function renderOutsideGate(
  page: React.ReactNode = (
    <main>
      <p>page</p>
    </main>
  )
) {
  const client = newQueryClient();
  return render(
    <QueryClientProvider client={client}>
      <ImpersonationBanner />
      <SessionProvider>{page}</SessionProvider>
    </QueryClientProvider>
  );
}

const banner = () =>
  waitFor(() => {
    const el = document.getElementById('pc-imp-banner');
    expect(el).not.toBeNull();
    return el!;
  });
const msg = () => document.querySelector('#pc-imp-banner [data-imp-msg]')!;

/** A people session signed in as bob, ending `left` ms from now. */
const people = (left = 12 * MIN - 30_000, over = {}) =>
  makeSession({
    listener: 'people',
    domain: 'example.org',
    impersonation: { ...IMPERSONATING, expires_at: new Date(Date.now() + left).toISOString(), ...over },
  });

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

function stubReload() {
  const reload = vi.fn();
  vi.stubGlobal('location', {
    ...window.location,
    href: window.location.href,
    origin: window.location.origin,
    protocol: 'https:',
    reload,
  });
  return reload;
}

const calls = (fetchMock: ReturnType<typeof mockApi>, key: string) =>
  fetchMock.mock.calls.filter(([req]) => `${req.method} ${new URL(req.url).pathname}` === key).length;

describe('ImpersonationBanner', () => {
  it('the fixed line with the reason, min left, ending', async () => {
    // TestBannerText: whole minutes left, rounded up, at least 1; "ending…" at or past the end.
    const now = Date.parse('2030-01-01T12:00:00Z');
    const at = (expires_at: string) => bannerText({ ...IMPERSONATING, expires_at }, now);
    expect(at('2030-01-01T12:12:00Z')).toBe(
      'You are signed in as bob (by root-admin) · reason “checking quota” · 12 min left'
    );
    expect(at('2030-01-01T12:11:00.500Z')).toMatch(/· 12 min left$/);
    expect(at('2030-01-01T12:00:01Z')).toMatch(/· 1 min left$/);
    expect(at('2030-01-01T12:00:00Z')).toMatch(/· reason “checking quota” · ending…$/);
    expect(at('2030-01-01T11:59:00Z')).toMatch(/· ending…$/);
    expect(at('nonsense')).toMatch(/· ending…$/);
    // An ended one (no record left) names no administrator.
    expect(
      bannerText({ admin: '', target: 'bob', started_at: '', expires_at: '2030-01-01T11:59:00Z', reason: '' }, now)
    ).toBe('You are signed in as bob (by an administrator) · ending…');

    // On a people page: #pc-imp-banner (role alert, data-imp-text), the line in data-imp-msg with the
    // target in bold, then Stop (#pc-imp-stop, data-imp-act="stop", 44 px).
    mockApi({ 'GET /api/session': () => json(people()) });
    const { baseElement } = renderOutsideGate();
    const el = await banner();
    expect(el).toHaveAttribute('role', 'alert');
    expect(el).toHaveAttribute('data-imp-text');
    expect(msg().textContent).toBe('You are signed in as bob (by root-admin) · reason “checking quota” · 12 min left');
    expect(msg().querySelector('b')!.textContent).toBe('bob');
    const stop = screen.getByRole('button', { name: 'Stop' });
    expect(stop.id).toBe('pc-imp-stop');
    expect(stop).toHaveAttribute('data-imp-act', 'stop');
    expect(stop).toBeEnabled();
    expect(stop.style.minHeight).toBe('var(--pc-touch)');
    // The line wraps on a phone; Stop keeps its size.
    expect(el.className).toContain('flex-wrap');
    expect(stop.className).toContain('shrink-0');
    expect((await axe(baseElement, AXE)).violations).toEqual([]);
  });

  it('the fixed line says ending… past the end', async () => {
    mockApi({ 'GET /api/session': () => json(people(-MIN)) });
    renderOutsideGate();
    await banner();
    expect(msg().textContent).toBe('You are signed in as bob (by root-admin) · reason “checking quota” · ending…');
  });

  it('escapes every value', async () => {
    // TestBannerEscapes (Review Focus 5): every server value is a text node.
    const hostile = { target: '<img src=x>', admin: '<b id="adm">x</b>', reason: '“</span><script>alert(1)</script>' };
    mockApi({ 'GET /api/session': () => json(people(12 * MIN - 30_000, hostile)) });
    const { unmount } = renderOutsideGate();
    await banner();
    expect(msg().textContent).toBe(
      'You are signed in as <img src=x> (by <b id="adm">x</b>) · reason ““</span><script>alert(1)</script>” · 12 min left'
    );
    expect(document.querySelector('img')).toBeNull();
    expect(document.body.querySelector('script')).toBeNull();
    expect(document.getElementById('adm')).toBeNull();
    unmount();

    // The Hub's banner too.
    mockApi({
      'GET /api/session': () => json(makeSession({ listener: 'hub', impersonation: { ...IMPERSONATING, ...hostile } })),
    });
    renderWithSession(<ImpersonationBanner />);
    await banner();
    expect(msg().textContent).toMatch(
      /^You are signed in as <img src=x> \(by <b id="adm">x<\/b>\) · reason ““<\/span><script>alert\(1\)<\/script>” · /
    );
    expect(document.querySelector('img')).toBeNull();
    expect(document.body.querySelector('script')).toBeNull();
    expect(document.getElementById('adm')).toBeNull();
  });

  it('Stop: stopping, failed, 404 already ended, sign_out posted', async () => {
    // TestBannerStop.
    const reload = stubReload();
    const submit = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {});
    let answer = deferred<Response>();
    const fetchMock = mockApi({
      'GET /api/session': () => json(people()),
      'POST /api/me/impersonation/stop': () => answer.promise,
    });
    const { unmount } = renderOutsideGate();
    await banner();
    const stop = screen.getByRole('button', { name: 'Stop' });

    // Stopping: "Stopping…", the button off.
    await userEvent.click(stop);
    expect(msg().textContent).toBe('Stopping…');
    expect(stop).toBeDisabled();

    // Failed: the reason, try again.
    answer.resolve(json({ error: 'the Hub didn’t answer' }, 502));
    await waitFor(() => expect(msg().textContent).toBe('Couldn’t stop: the Hub didn’t answer. Try again.'));
    expect(stop).toBeEnabled();

    // 404: already ended; nothing posted, no reload, the session asked again once.
    answer = deferred<Response>();
    await userEvent.click(stop);
    answer.resolve(json({ error: 'not found' }, 404));
    await waitFor(() => expect(msg().textContent).toBe('This session has already ended.'));
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
    await waitFor(() => expect(calls(fetchMock, 'GET /api/session')).toBe(2));
    expect(submit).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    unmount();

    // Stopped: the answer's sign_out as a POST form (data-imp-signout) after the referrer meta.
    let body = '';
    let contentType: string | null = null;
    mockApi({
      'GET /api/session': () => json(people()),
      'POST /api/me/impersonation/stop': async (req) => {
        body = await req.text();
        contentType = req.headers.get('content-type');
        return json({ sign_out: 'https://auth.example.org/oauth2/sign_out' });
      },
    });
    renderOutsideGate();
    const again = await screen.findByRole('button', { name: 'Stop' });
    expect(again).toHaveAttribute('data-imp-act', 'stop');
    await userEvent.click(again);
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(contentType).toBe('application/json');
    expect(body).toBe('{}');
    const form = document.querySelector<HTMLFormElement>('form[data-imp-signout]')!;
    expect(form.method).toBe('post');
    expect(form.getAttribute('action')).toBe('https://auth.example.org/oauth2/sign_out');
    expect(form.getAttribute('enctype')).toBe('text/plain');
    expect(form.elements.length).toBe(0);
    expect(document.querySelector('meta[data-imp-referrer][name=referrer][content=strict-origin]')).not.toBeNull();
    // Still "Stopping…" while the browser leaves.
    expect(msg().textContent).toBe('Stopping…');
    expect(screen.getByRole('button', { name: 'Stop' })).toBeDisabled();
  });

  it('a stop whose sign_out is not https posts nothing, never reloads, and asks the session again', async () => {
    const reload = stubReload();
    const submit = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {});
    let imp = true;
    const fetchMock = mockApi({
      'GET /api/session': () => json(imp ? people() : makeSession({ listener: 'people' })),
      'POST /api/me/impersonation/stop': () => {
        imp = false;
        return json({ sign_out: 'javascript:alert(1)' });
      },
    });
    renderOutsideGate();
    await userEvent.click(await screen.findByRole('button', { name: 'Stop' }));
    await waitFor(() => expect(document.getElementById('pc-imp-banner')).toBeNull());
    expect(calls(fetchMock, 'GET /api/session')).toBe(2);
    expect(submit).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('no banner when null', async () => {
    // TestNoBannerWhenNull: no impersonation, no banner (on both listeners); none while loading.
    for (const listener of ['people', 'hub'] as const) {
      mockApi({ 'GET /api/session': () => json(makeSession({ listener })) });
      const { unmount } = renderOutsideGate();
      await screen.findByText('page');
      expect(document.getElementById('pc-imp-banner')).toBeNull();
      unmount();
    }
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => {}))
    );
    const { unmount } = renderOutsideGate();
    expect(await screen.findByTestId('pc-session-loading')).toBeInTheDocument();
    expect(document.getElementById('pc-imp-banner')).toBeNull();
    unmount();
  });

  it('ending asks every 20 s and never loops', async () => {
    // TestBannerEndingNoReloadLoop (Review Focus 3).
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const reload = stubReload();
    let answer = people(-MIN);
    const fetchMock = mockApi({ 'GET /api/session': () => json(answer) });
    renderOutsideGate();
    await banner();
    expect(msg().textContent).toMatch(/· ending…$/);
    expect(calls(fetchMock, 'GET /api/session')).toBe(1);

    // Three ticks, three session reads, zero reloads; the banner stays while the Hub still answers it.
    for (let tick = 1; tick <= 3; tick++) {
      await act(() => vi.advanceTimersByTimeAsync(20_000));
      await vi.waitFor(() => expect(calls(fetchMock, 'GET /api/session')).toBe(1 + tick));
      expect(msg().textContent).toMatch(/· ending…$/);
    }
    expect(reload).not.toHaveBeenCalled();

    // It goes once the session answers no impersonation.
    answer = makeSession({ listener: 'people' });
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    await vi.waitFor(() => expect(document.getElementById('pc-imp-banner')).toBeNull());
    expect(calls(fetchMock, 'GET /api/session')).toBe(5);
    expect(reload).not.toHaveBeenCalled();
  });

  it('crossing the end time says ending… and asks again, once', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const reload = stubReload();
    const answer = people(30_000);
    const fetchMock = mockApi({ 'GET /api/session': () => json(answer) });
    renderOutsideGate();
    await banner();
    expect(msg().textContent).toMatch(/· 1 min left$/);
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    await vi.waitFor(() => expect(msg().textContent).toMatch(/· ending…$/));
    await vi.waitFor(() => expect(calls(fetchMock, 'GET /api/session')).toBe(2));
    expect(reload).not.toHaveBeenCalled();
  });

  it('unknown: a link to the Stop page', async () => {
    // TestBannerUnknown: the session read failed; above the shell's error.
    mockApi({ 'GET /api/session': () => json({ error: 'the Hub is busy' }, 500) });
    const { baseElement } = renderOutsideGate();
    const el = await banner();
    expect(el).toHaveAttribute('role', 'alert');
    expect(msg().textContent).toBe('Couldn’t check whether you’re signed in as someone else — Stop');
    const link = screen.getByRole('link', { name: 'Stop' });
    expect(link).toHaveAttribute('href', '/impersonation/stop/');
    expect(el.contains(link)).toBe(true);
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
    const error = await screen.findByText(/Couldn't load your session/);
    expect(el.compareDocumentPosition(error) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect((await axe(baseElement, AXE)).violations).toEqual([]);
  });

  it('unknown through AppProviders’ banner slot; a lost session is not unknown', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => ({
        matches: false,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }))
    );
    mockApi({ 'GET /api/session': () => json({ error: 'the Hub is busy' }, 500) });
    const { unmount } = render(
      <AppProviders banner={<ImpersonationBanner />}>
        <p>page</p>
      </AppProviders>
    );
    expect(await screen.findByRole('link', { name: 'Stop' })).toHaveAttribute('href', '/impersonation/stop/');
    expect(screen.queryByText('page')).toBeNull();
    unmount();

    // No slot (the Hub): nothing above the error.
    mockApi({ 'GET /api/session': () => json({ error: 'the Hub is busy' }, 500) });
    render(
      <AppProviders>
        <p>page</p>
      </AppProviders>
    );
    await screen.findByText(/Couldn't load your session/);
    expect(document.getElementById('pc-imp-banner')).toBeNull();
    cleanup();

    // A lost session (the client is reloading the page) is not unknown: no banner, the skeleton stays.
    const lost = vi.fn(async () => {
      throw new SessionLostError();
    });
    vi.stubGlobal('fetch', lost);
    render(
      <AppProviders banner={<ImpersonationBanner />}>
        <p>page</p>
      </AppProviders>
    );
    await vi.waitFor(() => expect(lost).toHaveBeenCalled());
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(await screen.findByTestId('pc-session-loading')).toBeInTheDocument();
    expect(document.getElementById('pc-imp-banner')).toBeNull();
  });

  it('a missing or empty reason drops the reason segment', async () => {
    const now = Date.parse('2030-01-01T12:00:00Z');
    for (const reason of ['', undefined]) {
      const imp = { ...IMPERSONATING, expires_at: '2030-01-01T12:12:00Z', reason } as typeof IMPERSONATING;
      expect(bannerText(imp, now)).toBe('You are signed in as bob (by root-admin) · 12 min left');
    }
    mockApi({ 'GET /api/session': () => json(people(12 * MIN - 30_000, { reason: '' })) });
    renderOutsideGate();
    await banner();
    expect(msg().textContent).toBe('You are signed in as bob (by root-admin) · 12 min left');
  });

  describe('on the Hub listener', () => {
    it("the line has the reason, since and until in the browser's own time zone, and the read-only note", async () => {
      // The browser's zone, not the session's time_zone (UTC here) and not UTC.
      const tz = process.env.TZ;
      process.env.TZ = 'Europe/Rome';
      try {
        mockApi({ 'GET /api/session': () => json(makeSession({ listener: 'hub', impersonation: IMPERSONATING })) });
        const { baseElement } = renderWithSession(<ImpersonationBanner />);
        const el = await banner();
        expect(el).toHaveAttribute('role', 'alert');
        expect(msg().textContent).toMatch(
          /^You are signed in as bob \(by root-admin\) · reason “checking quota” · \d+ min left$/
        );
        const zone = localHHMM('2030-01-01T12:00:00Z')!.split(' ')[1];
        expect(zone).toMatch(/^(CET|GMT\+1)$/);
        expect(el.querySelector('[data-imp-since]')!.textContent).toBe(` · since 13:00 ${zone}`);
        expect(el).toHaveTextContent(`since 13:00 ${zone} · until 13:30 ${zone}`);
        expect(el).not.toHaveTextContent('UTC');
        expect(el).toHaveTextContent('Read-only while impersonating');
        expect((await axe(baseElement, AXE)).violations).toEqual([]);
      } finally {
        if (tz === undefined) delete process.env.TZ;
        else process.env.TZ = tz;
      }
    });

    it('an ended impersonation (started_at "") shows no since', async () => {
      mockApi({
        'GET /api/session': () =>
          json(
            makeSession({ listener: 'hub', impersonation: { ...IMPERSONATING, admin: '', reason: '', started_at: '' } })
          ),
      });
      renderWithSession(<ImpersonationBanner />);
      const el = await banner();
      expect(el.querySelector('[data-imp-since]')).toBeNull();
      expect(el).not.toHaveTextContent('since');
      expect(el).toHaveTextContent('until ');
    });

    it('localHHMM: HH:MM and the zone short name; nothing for an empty or bad time', () => {
      expect(localHHMM('2030-01-01T12:30:00Z', 'UTC', 'en-GB')).toBe('12:30 UTC');
      expect(localHHMM('2030-01-01T12:30:00Z', 'Europe/Rome', 'en-GB')).toBe('13:30 CET');
      expect(localHHMM('2030-07-01T00:05:00Z', 'America/New_York', 'en-US')).toBe('20:05 EDT');
      for (const bad of ['', 'nope', null, undefined]) expect(localHHMM(bad)).toBeNull();
    });

    it('localHHMM: Latin digits under any locale', () => {
      for (const locale of ['ar', 'ar-EG', 'fa', 'hi-IN-u-nu-deva', 'th-TH-u-nu-thai']) {
        expect(localHHMM('2030-01-01T12:30:00Z', 'UTC', locale)).toMatch(/^12:30(\s|$)/);
      }
    });

    it("Stop is a link to the people listener's Stop page, and never POSTs the Hub", async () => {
      const fetchMock = mockApi({
        'GET /api/session': () =>
          json(
            makeSession({ listener: 'hub', people_url: 'https://people.example.test/', impersonation: IMPERSONATING })
          ),
      });
      renderWithSession(<ImpersonationBanner />);
      const stop = await screen.findByRole('link', { name: 'Stop' });
      expect(stop.id).toBe('pc-imp-stop');
      expect(stop).toHaveAttribute('href', 'https://people.example.test/impersonation/stop/');
      expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
      stop.addEventListener('click', (e) => e.preventDefault()); // jsdom can't navigate
      await userEvent.click(stop);
      expect(fetchMock.mock.calls.map(([req]) => `${req.method} ${new URL(req.url).pathname}`)).toEqual([
        'GET /api/session',
      ]);
    });

    it('adds the trailing slash people_url should carry', async () => {
      mockApi({
        'GET /api/session': () =>
          json(
            makeSession({ listener: 'hub', people_url: 'https://people.example.test', impersonation: IMPERSONATING })
          ),
      });
      renderWithSession(<ImpersonationBanner />);
      expect(await screen.findByRole('link', { name: 'Stop' })).toHaveAttribute(
        'href',
        'https://people.example.test/impersonation/stop/'
      );
    });

    it.each(['', 'javascript:alert(1)', 'ftp://people.example.test/', '//evil.test/', '/impersonation/'])(
      'with an unusable people_url %j: no link, a disabled Stop that says where to stop',
      async (people_url) => {
        mockApi({
          'GET /api/session': () => json(makeSession({ listener: 'hub', people_url, impersonation: IMPERSONATING })),
        });
        renderWithSession(<ImpersonationBanner />);
        const stop = await screen.findByRole('button', { name: 'Stop' });
        expect(stop.id).toBe('pc-imp-stop');
        expect(stop).toBeDisabled();
        expect(screen.queryByRole('link', { name: 'Stop' })).toBeNull();
        expect(document.getElementById('pc-imp-banner')).toHaveTextContent('Stop it on the people page.');
      }
    );
  });
});
