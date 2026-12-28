import { describe, it, expect, afterEach, vi } from 'vitest';
import { screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { Session } from '@portcullis/api';
import { SignOutForm } from './sign-out';
import { makeSession, mockApi, json, renderWithSession, IMPERSONATING, type Route } from '../../test/session-fixture';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.querySelectorAll('form[data-imp-signout]').forEach((f) => f.remove());
  document.querySelectorAll('meta[data-imp-referrer]').forEach((m) => m.remove());
});

type Posted = { form: HTMLFormElement; action: string; enctype: string; meta: string | null; connected: boolean };

/** Spy on form.submit(): what was posted, and the referrer meta at that moment. */
function spySubmit() {
  const posted: Posted[] = [];
  vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(function (this: HTMLFormElement) {
    posted.push({
      form: this,
      action: this.getAttribute('action') ?? '',
      enctype: this.getAttribute('enctype') ?? '',
      meta: document.head.querySelector('meta[data-imp-referrer]')?.getAttribute('content') ?? null,
      connected: this.isConnected,
    });
  });
  return posted;
}

function renderForm(session: Session, routes: Record<string, Route> = {}) {
  const fetchMock = mockApi({ 'GET /api/session': () => json(session), ...routes });
  const r = renderWithSession(
    <main>
      <SignOutForm variant="button" />
    </main>
  );
  const calls = () => fetchMock.mock.calls.map(([q]) => `${q.method} ${new URL(q.url).pathname}`);
  return { ...r, calls };
}

const SESSION = makeSession({ listener: 'people', domain: 'example.org', user: 'bob' });
const IMP = makeSession({ ...SESSION, impersonation: IMPERSONATING });

describe('SignOutForm', () => {
  it('posts the form with the strict-origin referrer', async () => {
    const posted = spySubmit();
    const { calls, baseElement } = renderForm(SESSION);
    const button = await screen.findByRole('button', { name: 'Sign out' });
    expect(button).toHaveAttribute('id', 'pn-sign-out');
    expect(button.style.minHeight).toBe('var(--pc-touch)');
    const form = button.closest('form')!;
    expect(form).toHaveAttribute('data-pn-signout');
    expect(form).toHaveAttribute('method', 'post');
    expect(form).toHaveAttribute('action', 'https://auth.example.org/oauth2/sign_out');
    expect(form).toHaveAttribute('enctype', 'text/plain');
    expect(form.querySelector('input')).toBeNull();
    expect(document.head.querySelector('meta[data-imp-referrer]')).toBeNull();
    expect((await axe(baseElement, { rules: { 'color-contrast': { enabled: false } } })).violations).toEqual([]);

    await userEvent.click(button);
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toEqual({
      form,
      action: 'https://auth.example.org/oauth2/sign_out',
      enctype: 'text/plain',
      meta: 'strict-origin',
      connected: true,
    });
    const meta = document.head.querySelector('meta[data-imp-referrer]')!;
    expect(meta).toHaveAttribute('name', 'referrer');
    expect(calls()).toEqual(['GET /api/session']);
  });

  it('impersonating: Stop first, then its sign_out; 404 posts the form; failure posts nothing', async () => {
    // 200: Stop's own answer is posted.
    let posted = spySubmit();
    let r = renderForm(IMP, {
      'POST /api/me/impersonation/stop': () => json({ sign_out: 'https://auth.example.org/oauth2/sign_out?x=1' }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Stop and sign out' }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(r.calls()).toEqual(['GET /api/session', 'POST /api/me/impersonation/stop']);
    expect(posted[0]!.form).toHaveAttribute('data-imp-signout');
    expect(posted[0]!.action).toBe('https://auth.example.org/oauth2/sign_out?x=1');
    expect(posted[0]!.enctype).toBe('text/plain');
    expect(posted[0]!.meta).toBe('strict-origin');
    cleanup();
    vi.restoreAllMocks();
    document.querySelectorAll('form[data-imp-signout]').forEach((f) => f.remove());

    // 404 (already ended): the same sign-out POST (from an attached form), nothing reloads.
    posted = spySubmit();
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, href: window.location.href, protocol: 'https:', reload });
    r = renderForm(IMP, {
      'POST /api/me/impersonation/stop': () => json({ error: 'no running impersonation' }, 404),
    });
    const button = await screen.findByRole('button', { name: 'Stop and sign out' });
    await userEvent.click(button);
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]!.action).toBe(button.closest('form')!.getAttribute('action'));
    expect(posted[0]!.action).toBe('https://auth.example.org/oauth2/sign_out');
    expect(posted[0]!.enctype).toBe('text/plain');
    expect(posted[0]!.connected).toBe(true);
    expect(posted[0]!.form.querySelector('input')).toBeNull();
    expect(posted[0]!.meta).toBe('strict-origin');
    expect(reload).not.toHaveBeenCalled();
    expect(r.calls()).toEqual(['GET /api/session', 'POST /api/me/impersonation/stop']);
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.querySelectorAll('form[data-imp-signout]').forEach((f) => f.remove());

    // A failure: the reason inline, nothing posted; a second try can succeed.
    posted = spySubmit();
    let status = 500;
    r = renderForm(IMP, {
      'POST /api/me/impersonation/stop': () =>
        status === 500
          ? json({ error: 'the <b>store</b> is down' }, 500)
          : json({ sign_out: 'https://auth.example.org/oauth2/sign_out' }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Stop and sign out' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Couldn’t stop: the <b>store</b> is down. Try again.');
    expect(alert.querySelector('b')).toBeNull();
    expect(posted).toEqual([]);
    expect((await axe(r.baseElement, { rules: { 'color-contrast': { enabled: false } } })).violations).toEqual([]);
    status = 200;
    await userEvent.click(screen.getByRole('button', { name: 'Stop and sign out' }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('on the Hub: the same Sign out POST; impersonating, Stop and sign out opens the people Stop page', async () => {
    // Not impersonating: the plain sign-out form, as on people.<domain>.
    const posted = spySubmit();
    const hub = makeSession({ listener: 'hub', domain: 'example.org', people_url: 'https://people.example.org/' });
    let r = renderForm(hub);
    const button = await screen.findByRole('button', { name: 'Sign out' });
    expect(button).toHaveAttribute('id', 'pn-sign-out');
    const form = button.closest('form')!;
    expect(form).toHaveAttribute('data-pn-signout');
    expect(form).toHaveAttribute('action', 'https://auth.example.org/oauth2/sign_out');
    await userEvent.click(button);
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]!.meta).toBe('strict-origin');
    cleanup();

    // Impersonating: the Hub can't run Stop (a people-only route), so it is a
    // link to the people Stop page; no form, no POST, no stop call from here.
    const hubImp = makeSession({ ...hub, impersonation: IMPERSONATING });
    r = renderForm(hubImp);
    const link = await screen.findByRole('link', { name: 'Stop and sign out' });
    expect(link).toHaveAttribute('id', 'pn-sign-out');
    expect(link).toHaveAttribute('href', 'https://people.example.org/impersonation/stop/');
    expect(link.style.minHeight).toBe('var(--pc-touch)');
    expect(r.container.querySelector('form')).toBeNull();
    expect((await axe(r.baseElement, { rules: { 'color-contrast': { enabled: false } } })).violations).toEqual([]);
    expect(r.calls()).toEqual(['GET /api/session']);
    cleanup();

    // No usable people_url: no Stop page to go to, so the plain Sign out.
    r = renderForm(makeSession({ ...hubImp, people_url: 'javascript:alert(1)' }));
    const plain = await screen.findByRole('button', { name: 'Sign out' });
    expect(plain).toHaveAttribute('id', 'pn-sign-out');
    expect(screen.queryByRole('link')).toBeNull();
    // ...and it says so: the impersonation keeps running until its end.
    const hint = plain.closest('form')!.querySelector('[data-pn-signout-hint]');
    expect(hint).toHaveTextContent(
      `Signing in as ${IMPERSONATING.target} keeps running until it ends. Stop it on the people page.`
    );
    expect((await axe(r.baseElement, { rules: { 'color-contrast': { enabled: false } } })).violations).toEqual([]);
    cleanup();

    // Not impersonating, or on people.<domain>: no hint.
    renderForm(makeSession({ ...hub, people_url: 'javascript:alert(1)' }));
    expect(await screen.findByRole('button', { name: 'Sign out' })).toBeInTheDocument();
    expect(document.querySelector('[data-pn-signout-hint]')).toBeNull();
    cleanup();
    renderForm(IMP);
    expect(await screen.findByRole('button', { name: 'Stop and sign out' })).toBeInTheDocument();
    expect(document.querySelector('[data-pn-signout-hint]')).toBeNull();
  });

  it("isn't drawn for a domain that isn't a plain host name", async () => {
    for (const domain of ['', 'Example.org', 'evil.org/x', 'a b', 'x"y']) {
      const { unmount, container } = renderForm(makeSession({ ...SESSION, domain }));
      await waitFor(() => expect(container.querySelector('main')).not.toBeNull());
      expect(container.querySelector('form')).toBeNull();
      unmount();
    }
  });
});
