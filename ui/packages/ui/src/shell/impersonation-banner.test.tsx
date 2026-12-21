import { describe, it, expect, afterEach, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { ImpersonationBanner, ImpersonationStop, bannerText } from './impersonation-banner';
import { makeSession, mockApi, json, renderWithSession, IMPERSONATING } from '../../test/session-fixture';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.querySelectorAll('form[data-imp-signout]').forEach((f) => f.remove());
  document.querySelectorAll('meta[data-imp-referrer]').forEach((m) => m.remove());
});

describe('bannerText', () => {
  const now = Date.parse('2030-01-01T12:00:00Z');
  it('says who you are signed in as, by whom, and the minutes left', () => {
    expect(bannerText(IMPERSONATING, now)).toBe('You are signed in as bob (by root-admin) · 30 min left');
  });
  it('rounds up and never says 0 while time is left', () => {
    expect(bannerText({ ...IMPERSONATING, expires_at: '2030-01-01T12:00:01Z' }, now)).toMatch(/· 1 min left$/);
  });
  it('at or past the end (or an unreadable time) says ending…', () => {
    expect(bannerText({ ...IMPERSONATING, expires_at: '2030-01-01T12:00:00Z' }, now)).toMatch(/· ending…$/);
    expect(bannerText({ ...IMPERSONATING, expires_at: 'nonsense' }, now)).toMatch(/· ending…$/);
  });
});

describe('ImpersonationBanner', () => {
  it('renders nothing without an impersonation', async () => {
    mockApi({ 'GET /api/session': () => json(makeSession()) });
    renderWithSession(
      <>
        <ImpersonationBanner />
        <p>ready</p>
      </>
    );
    await screen.findByText('ready');
    expect(document.getElementById('pc-imp-banner')).toBeNull();
  });

  it('shows #pc-imp-banner with the text, the read-only note and #pc-imp-stop', async () => {
    mockApi({ 'GET /api/session': () => json(makeSession({ impersonation: IMPERSONATING })) });
    const { baseElement } = renderWithSession(<ImpersonationBanner />);
    const banner = await waitFor(() => {
      const el = document.getElementById('pc-imp-banner');
      expect(el).not.toBeNull();
      return el!;
    });
    expect(banner).toHaveAttribute('role', 'alert');
    expect(banner).toHaveTextContent('You are signed in as bob (by root-admin)');
    expect(banner).toHaveTextContent(/until /);
    expect(banner).toHaveTextContent('Read-only while impersonating');
    const stop = document.getElementById('pc-imp-stop')!;
    expect(stop).toHaveTextContent('Stop');
    const results = await axe(baseElement, { rules: { 'color-contrast': { enabled: false } } });
    expect(results.violations).toEqual([]);
  });

  it('Stop POSTs /api/me/impersonation/stop as JSON, then submits the sign-out as a POST form', async () => {
    const submit = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {});
    let body = '';
    let contentType: string | null = null;
    mockApi({
      'GET /api/session': () => json(makeSession({ listener: 'people', impersonation: IMPERSONATING })),
      'POST /api/me/impersonation/stop': async (req) => {
        body = await req.text();
        contentType = req.headers.get('content-type');
        return json({ sign_out: 'https://auth.example.test/oauth2/sign_out' });
      },
    });
    renderWithSession(<ImpersonationBanner />);
    await userEvent.click(await screen.findByRole('button', { name: 'Stop' }));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(contentType).toBe('application/json');
    expect(body).toBe('{}');
    const form = document.querySelector<HTMLFormElement>('form[data-imp-signout]')!;
    expect(form.method).toBe('post');
    expect(form.getAttribute('action')).toBe('https://auth.example.test/oauth2/sign_out');
    expect(form.getAttribute('enctype')).toBe('text/plain');
    expect(form.elements.length).toBe(0);
    expect(document.querySelector('meta[name=referrer][content=strict-origin]')).not.toBeNull();
  });

  it('refuses a non-https sign-out URL (reloads instead)', async () => {
    const submit = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {});
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, href: window.location.href, origin: window.location.origin, protocol: 'https:', reload });
    mockApi({
      'GET /api/session': () => json(makeSession({ listener: 'people', impersonation: IMPERSONATING })),
      'POST /api/me/impersonation/stop': () => json({ sign_out: 'javascript:alert(1)' }),
    });
    renderWithSession(<ImpersonationBanner />);
    await userEvent.click(await screen.findByRole('button', { name: 'Stop' }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(submit).not.toHaveBeenCalled();
  });

  it('a failed Stop says so and re-enables the button', async () => {
    mockApi({
      'GET /api/session': () => json(makeSession({ listener: 'people', impersonation: IMPERSONATING })),
      'POST /api/me/impersonation/stop': () => json({ error: 'the Hub is busy' }, 500),
    });
    renderWithSession(<ImpersonationBanner />);
    const stop = await screen.findByRole('button', { name: 'Stop' });
    await userEvent.click(stop);
    expect(await screen.findByRole('status')).toHaveTextContent("Couldn't stop: the Hub is busy. Try again.");
    expect(stop).toBeEnabled();
  });

  describe('on the Hub listener', () => {
    it("Stop is a link to the people listener's Stop page, and never POSTs the Hub", async () => {
      const fetchMock = mockApi({
        'GET /api/session': () =>
          json(makeSession({ listener: 'hub', people_url: 'https://people.example.test/', impersonation: IMPERSONATING })),
      });
      renderWithSession(<ImpersonationBanner />);
      const stop = await screen.findByRole('link', { name: 'Stop' });
      expect(stop.id).toBe('pc-imp-stop');
      expect(stop).toHaveAttribute('href', 'https://people.example.test/impersonation/stop');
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
          json(makeSession({ listener: 'hub', people_url: 'https://people.example.test', impersonation: IMPERSONATING })),
      });
      renderWithSession(<ImpersonationBanner />);
      expect(await screen.findByRole('link', { name: 'Stop' })).toHaveAttribute(
        'href',
        'https://people.example.test/impersonation/stop'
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

describe('ImpersonationStop (the people Stop page)', () => {
  it('names who you are signed in as and stops through the people endpoint', async () => {
    const submit = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {});
    let posted = 0;
    mockApi({
      'GET /api/session': () => json(makeSession({ listener: 'people', impersonation: IMPERSONATING })),
      'POST /api/me/impersonation/stop': () => {
        posted += 1;
        return json({ sign_out: 'https://auth.example.test/oauth2/sign_out' });
      },
    });
    renderWithSession(<ImpersonationStop />);
    expect(await screen.findByRole('heading', { name: 'Stop signing in as bob' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Stop' }));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(posted).toBe(1);
  });

  it('says Nothing to stop without an impersonation', async () => {
    mockApi({ 'GET /api/session': () => json(makeSession({ listener: 'people' })) });
    renderWithSession(<ImpersonationStop />);
    expect(await screen.findByRole('heading', { name: 'Nothing to stop' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
  });
});
