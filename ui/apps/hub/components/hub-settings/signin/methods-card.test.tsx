/**
 * Plan 7a Task 3: the Sign-in methods card. A method the Hub says can't
 * be switched off is locked with its reason on the page under the switch
 * (TestSignInSwitchWhy, Review Focus 2: no title, no "why?"); switching on
 * applies at once with a toast, switching off asks the Hub first; a
 * refusal shows under the row and the view is read again.
 */
import * as React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import type { SignInChange, SignInView } from '@portcullis/api';
import { ConfirmProvider, Toaster } from '@portcullis/ui';
import { MethodsCard } from './methods-card';
import { useSignIn } from '../../../lib/hub-settings/signin/queries';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { LOCK_WHY, SIGNIN_METHODS, signinView } from '../../../test/fixtures/signin';
import { json, makeSession, mockApi, renderWithSession, type Route } from '../../../../../packages/ui/test/session-fixture';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Harness() {
  const q = useSignIn();
  return q.data ? <MethodsCard view={q.data} /> : null;
}

type Call = { method: string; path: string; body?: unknown };

function mount(views: SignInView[], routes: Record<string, Route> = {}) {
  const calls: Call[] = [];
  let reads = 0;
  const all: Record<string, Route> = {
    'GET /api/session': () => json(makeSession()),
    'GET /api/signin': () => json(views[Math.min(reads++, views.length - 1)]),
    'GET /api/nav-counts': () => json({}),
    ...routes,
  };
  const logged: Record<string, Route> = {};
  for (const [k, r] of Object.entries(all)) {
    logged[k] = async (req) => {
      const text = req.method === 'GET' ? '' : await req.clone().text();
      calls.push({ method: req.method, path: new URL(req.url).pathname, body: text ? JSON.parse(text) : undefined });
      return r(req);
    };
  }
  mockApi(logged);
  const view = renderWithSession(
    <ConfirmProvider>
      <Harness />
      <Toaster />
    </ConfirmProvider>
  );
  return { ...view, calls, reads: () => reads };
}

const row = (id: string) => document.querySelector(`[data-signin-method-row="${id}"]`) as HTMLElement;
const sw = (id: string) => document.querySelector(`[data-signin-action="method"][data-method="${id}"]`) as HTMLElement;
const signinCalls = (calls: Call[]) => calls.filter((c) => c.path.startsWith('/api/signin')).map((c) => `${c.method} ${c.path}`);

const withMethod = (id: string, over: Partial<SignInView['methods'][number]>): SignInView =>
  signinView({ methods: SIGNIN_METHODS.map((m) => (m.id === id ? { ...m, ...over } : m)) });

const changed = (view: SignInView): SignInChange => ({ view, restarts: [], warnings: [] });

describe('<MethodsCard>', () => {
  it('locked switch says why under it', async () => {
    stubWide(true);
    const { container } = mount([signinView()]);
    const card = await screen.findByRole('region', { name: 'Sign-in methods' });
    expect(card.id).toBe('methods');
    expect([...card.querySelectorAll('th')].map((th) => th.textContent)).toEqual([
      'Method',
      'Strength',
      'On',
      'People who have it',
    ]);
    expect([...card.querySelectorAll('[data-signin-method-row]')].map((r) => r.getAttribute('data-signin-method-row'))).toEqual(
      SIGNIN_METHODS.map((m) => m.id)
    );

    // The locked one: disabled, described by the lock line under it.
    const key = sw('security_key');
    expect(row('security_key').contains(key)).toBe(true);
    expect(key.getAttribute('role')).toBe('switch');
    expect(key.getAttribute('aria-checked')).toBe('true');
    expect(key).toBeDisabled();
    const lock = document.getElementById(key.getAttribute('aria-describedby')!)!;
    expect(lock.textContent).toBe(`Can't be switched off: ${LOCK_WHY}.`);
    expect(lock.getAttribute('data-locked')).toBe('last_admin_method');
    expect(row('security_key').contains(lock)).toBe(true);
    expect(card.querySelector('[title]')).toBeNull();
    expect(card.textContent).not.toContain('why?');

    // The others are plain switches.
    for (const m of SIGNIN_METHODS.filter((m) => m.id !== 'security_key')) {
      const s = sw(m.id);
      expect(s).not.toBeDisabled();
      expect(s.getAttribute('aria-label')).toBe(m.label);
      expect(row(m.id).querySelector('[data-locked]')).toBeNull();
    }
    expect(sw('password').hasAttribute('aria-describedby')).toBe(false);

    // Strength, people, the TOTP line, the footnote.
    expect(within(row('password')).getByText('1.0 / 5')).toBeTruthy();
    expect(row('password').textContent).toContain('12 of 14');
    expect(row('totp').textContent).toContain('off: not offered, not accepted');
    const totpLine = 'Never the only way in: a code counts only after another switched-on method in the same sign-in.';
    expect(row('totp').textContent).toContain(totpLine);
    expect(document.getElementById(sw('totp').getAttribute('aria-describedby')!)!.textContent).toBe(totpLine);
    expect(card.textContent).toContain(
      'Switching off a method an enabled template needs, or one the last administrators sign in with, is refused, with the templates, apps and people named.'
    );
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('people unknown read "not known yet"; below md each method is a card', async () => {
    stubWide(false);
    const { container } = mount([signinView({ people_total: -1 })]);
    await screen.findByRole('region', { name: 'Sign-in methods' });
    expect(container.querySelector('table')).toBeNull();
    expect(row('password').textContent).toContain('Password · on');
    expect(row('password').textContent).toContain('1.0 / 5 · not known yet');
    expect(row('totp').textContent).toContain('Authenticator app · off');
    expect(row('security_key').textContent).toContain(`Can't be switched off: ${LOCK_WHY}.`);
    expect(sw('security_key')).toBeDisabled();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('on applies at once with a toast; a refusal reads the view again', async () => {
    stubWide(true);
    const totpOn = withMethod('totp', { on: true, people: 1 });
    const putAnswer = () => json(changed(totpOn));
    const { calls, reads } = mount([signinView()], {
      'PUT /api/signin/methods/totp': () => putAnswer(),
      'POST /api/signin/impact': () => json({ affected: [], unknown: '' }),
      'PUT /api/signin/methods/password': () => json(changed(withMethod('password', { on: false }))),
      'PUT /api/signin/methods/browser_cert': () =>
        new Response(JSON.stringify({ error: 'Browser certificate is needed by an enabled template' }), {
          status: 409,
          headers: {
            'Content-Type': 'application/json',
            'X-Portcullis-Error-Kind': 'in_use',
            'X-Portcullis-Error-By': 'template:family',
          },
        }),
    });
    await screen.findByRole('region', { name: 'Sign-in methods' });

    // On: at once, no impact asked.
    fireEvent.click(sw('totp'));
    await screen.findByText('Authenticator app is switched on.');
    await waitFor(() => expect(sw('totp').getAttribute('aria-checked')).toBe('true'));
    expect(signinCalls(calls)).toEqual(['GET /api/signin', 'PUT /api/signin/methods/totp']);
    expect(calls.find((c) => c.method === 'PUT')!.body).toEqual({ on: true });

    // Off: the Hub is asked first; nobody blocked → applied.
    calls.length = 0;
    fireEvent.click(sw('password'));
    await screen.findByText('Password is switched off.');
    expect(signinCalls(calls)).toEqual(['POST /api/signin/impact', 'PUT /api/signin/methods/password']);
    expect(calls[0]!.body).toEqual({ method: 'password', on: false });
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(sw('password').getAttribute('aria-checked')).toBe('false'));

    // A refusal: under the row, with the templates that need it; the view read again.
    const before = reads();
    calls.length = 0;
    fireEvent.click(sw('browser_cert'));
    const err = await waitFor(() => {
      const e = document.querySelector('[data-signin-err="method:browser_cert"]');
      expect(e).not.toBeNull();
      return e as HTMLElement;
    });
    expect(err.querySelector('[data-in-use]')).not.toBeNull();
    expect(err.textContent).toContain('Browser certificate is needed by an enabled template');
    expect(err.textContent).toContain('Sign-in template family');
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
    expect(sw('browser_cert').getAttribute('aria-checked')).toBe('true');
    expect(screen.queryByText('Browser certificate is switched off.')).toBeNull();
    // The refusal sits after the row, not in another one.
    expect(row('browser_cert').nextElementSibling!.contains(err)).toBe(true);
    expect(document.querySelectorAll('[data-signin-err]')).toHaveLength(1);
  });

  it('a stale view: the Hub still refuses the last administrators\u2019 method, and the lock line comes back', async () => {
    stubWide(true);
    const stale = withMethod('security_key', { off_blocked: undefined, off_blocked_code: undefined });
    mount([stale, signinView()], {
      'POST /api/signin/impact': () => json({ affected: [], unknown: '' }),
      'PUT /api/signin/methods/security_key': () =>
        new Response(JSON.stringify({ error: 'the last administrators sign in with YubiKey touch' }), {
          status: 409,
          headers: { 'Content-Type': 'application/json', 'X-Portcullis-Error-Kind': 'last_admin_method' },
        }),
    });
    await screen.findByRole('region', { name: 'Sign-in methods' });
    expect(sw('security_key')).not.toBeDisabled();
    fireEvent.click(sw('security_key'));
    const err = await waitFor(() => {
      const e = document.querySelector('[data-signin-err="method:security_key"]');
      expect(e?.textContent).toBe('the last administrators sign in with YubiKey touch');
      return e as HTMLElement;
    });
    expect(err.getAttribute('role')).toBe('alert');
    await waitFor(() => expect(sw('security_key')).toBeDisabled());
    expect(sw('security_key').getAttribute('aria-checked')).toBe('true');
    expect(row('security_key').querySelector('[data-locked="last_admin_method"]')).not.toBeNull();
  });
});
