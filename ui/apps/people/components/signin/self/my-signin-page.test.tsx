/**
 * Plan 9e Task 3: your Sign-in page — the rows in the view's order with
 * the self actions (TestMySignInPageRendersMockupRows), read-only while
 * an administrator is signed in as you (TestMySignInReadOnlyWhileImpersonated),
 * the mount roots, hostile labels, a failed read, and ?refresh=1 once.
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import * as React from 'react';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { MySignInPage } from './my-signin-page';
import { useSelfView } from './use-self-view';
import { renderSelf, selfRoutes, serveSelf } from '../../../test/self-harness';
import { mySignIn } from '../../../test/self-fixtures';
import { findEl } from '../../../test/person-fixtures';
import { AXE_RULES, sessionOf } from '../../../test/render-people';

const YK_VALID = {
  serial: '7E00B1C5',
  kind: 'yubikey',
  status: 'valid' as const,
  not_before: '2026-03-04T00:00:00Z',
  not_after: '2027-03-04T00:00:00Z',
};

function view(over: Parameters<typeof mySignIn>[0] = {}, label?: string) {
  const v = mySignIn(over, label);
  return { ...v, certificates: [...v.certificates.filter((c) => c.kind !== 'yubikey'), YK_VALID], ...over };
}

const acts = (root: ParentNode) =>
  [...root.querySelectorAll<HTMLElement>('button[data-msi-act]')]
    .map((b) => b.dataset.msiAct!)
    .filter((a) => a !== 'hist-reload' && a !== 'hist-more');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-22T12:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('<MySignInPage>', () => {
  it("rows in the view's order, off methods without actions, the self actions", async () => {
    serveSelf('bob', selfRoutes({ 'GET /api/me/signin': () => json(view()) }));
    const r = renderSelf(<MySignInPage />);
    await findEl(r.container, '[data-msi-method="yubikey_cert"]');
    expect([...r.container.querySelectorAll<HTMLElement>('[data-msi-method]')].map((e) => e.dataset.msiMethod)).toEqual(
      view().methods.map((m) => m.id)
    );
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Sign-in');
    expect(screen.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(
      expect.arrayContaining(['#msi-methods', '#msi-apps', '#msi-mail-h', '#msi-vpn-h', '#myssh-root', '#msi-hist-h'])
    );
    // The off method: its words, no action.
    const off = r.container.querySelector<HTMLElement>('[data-msi-method="passkey_device"]')!;
    expect(off).toHaveTextContent('off on this server');
    expect(off.querySelector('button, a')).toBeNull();
    // The self actions, each on its row.
    const row = (id: string) => r.container.querySelector<HTMLElement>(`[data-msi-method="${id}"]`)!;
    expect(acts(row('password'))).toEqual(['pw-change', 'pw-remove']);
    expect(within(row('password')).getByRole('button', { name: 'Change…' })).toBeEnabled();
    expect(acts(row('totp'))).toEqual(['totp-add']);
    expect(acts(row('browser_cert'))).toEqual(['bc-create']);
    expect(acts(row('yubikey_cert'))).toEqual(['yk-renew']);
    const add = within(row('passkey_synced')).getByRole('link', { name: /\+ Add/ });
    expect(add).toHaveAttribute(
      'href',
      'https://auth.example.org/realms/portcullis/account/account-security/signing-in'
    );
    expect(add).toHaveAttribute('target', '_blank');
    expect(add).toHaveAttribute('rel', 'noopener noreferrer');
    expect(add).toHaveAttribute('title', 'opens your account page in a new tab');
    // Each key's Rename, each app's three.
    const rename = r.container.querySelector<HTMLElement>('[data-msi-key="pk-1"] [data-msi-act="pk-rename"]')!;
    expect(rename.dataset.cred).toBe('pk-1');
    expect(rename.dataset.method).toBe('passkey_synced');
    expect(acts(r.container.querySelector('[data-msi-auth="otp-1"]')!)).toEqual([
      'totp-rename',
      'totp-replace',
      'totp-remove',
    ]);
    // The apps' words.
    const apps = r.container.querySelector<HTMLElement>('#msi-apps')!;
    expect(apps).toHaveTextContent('you can sign in');
    expect(apps).toHaveTextContent('none of your methods meets it');
    expect(apps).toHaveTextContent('not known yet');
    expect(r.container.querySelector('[data-msi-readonly]')).toBeNull();
    await waitFor(() => expect(r.container.querySelector('[data-msi-hist]')).not.toBeNull());
    expect((await axe(r.container, AXE_RULES)).violations).toEqual([]);
  });

  it('the limits: the most allowed, ask your admin, a full certificate list', async () => {
    // Only a password set, add_stronger off; three certificates of three.
    const pwOnly = view().methods.map((m) =>
      m.id === 'password' || m.state === 'off' ? m : { ...m, state: 'none' as const, passkeys: [], authenticators: [] }
    );
    serveSelf(
      'bob',
      selfRoutes({
        'GET /api/me/signin': () => json(view({ add_stronger: false, methods: pwOnly, active_browser_certs: 3 })),
      })
    );
    const r = renderSelf(<MySignInPage />);
    const totp = await findEl(r.container, '[data-msi-method="totp"]');
    expect(totp.querySelector('[data-msi-askadmin]')).toHaveTextContent(
      'Ask your admin for a setup link: adding a code first needs a passkey or YubiKey.'
    );
    expect(acts(totp)).toEqual([]);
    const bc = r.container.querySelector<HTMLElement>('[data-msi-method="browser_cert"] [data-msi-act="bc-create"]')!;
    expect(bc).toBeDisabled();
    expect(r.container.querySelector('[data-msi-method="browser_cert"]')).toHaveTextContent(
      'You have the most allowed (3): revoke one first.'
    );
    cleanup();

    const three = [1, 2, 3].map((i) => ({ id: `otp-${i}`, label: `App ${i}`, created_at: '2026-10-01T10:00:00Z' }));
    serveSelf(
      'bob',
      selfRoutes({
        'GET /api/me/signin': () =>
          json(view({ methods: view().methods.map((m) => (m.id === 'totp' ? { ...m, authenticators: three } : m)) })),
      })
    );
    const r2 = renderSelf(<MySignInPage />);
    const t2 = await findEl(r2.container, '[data-msi-method="totp"]');
    expect(t2).toHaveTextContent('3 set up: the most allowed');
    expect(t2.querySelector('[data-msi-act="totp-add"]')).toBeNull();
  });

  it('read-only while signed in as you', async () => {
    const s = serveSelf('imp', selfRoutes({ 'GET /api/me/signin': () => json(view()) }));
    const r = renderSelf(<MySignInPage />);
    const ro = await findEl(r.container, '[data-msi-readonly]');
    expect(ro).toHaveTextContent('Changes are off while alice is signed in as you.');
    await findEl(r.container, '[data-msi-method="yubikey_cert"]');
    expect(acts(r.container)).toEqual([]);
    expect(r.container.querySelector('[data-msi-add]')).toBeNull();
    expect(r.container.querySelector('[data-msi-act="revoke"]')).toBeNull();
    // Reads still work: Refresh, Show older.
    const more = await findEl<HTMLButtonElement>(r.container, '[data-msi-act="hist-more"]');
    fireEvent.click(more);
    await waitFor(() =>
      expect(s.reads('/api/me/signin/history').some((x) => x.search.includes('before=c1'))).toBe(true)
    );
    const n = s.reads('/api/me/signin/history').length;
    fireEvent.click(r.container.querySelector<HTMLButtonElement>('[data-msi-act="hist-reload"]')!);
    await waitFor(() => expect(s.reads('/api/me/signin/history').length).toBeGreaterThan(n));
    expect(s.writes()).toEqual([]);
    expect((await axe(r.container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // Without the impersonation every action is back.
    serveSelf('bob', selfRoutes({ 'GET /api/me/signin': () => json(view()) }));
    const r2 = renderSelf(<MySignInPage />);
    await findEl(r2.container, '[data-msi-method="yubikey_cert"] [data-msi-act="yk-renew"]');
    expect(r2.container.querySelector('[data-msi-readonly]')).toBeNull();
    expect(acts(r2.container).length).toBeGreaterThan(5);
  });

  it('read-only after the impersonation ended but the request still carries it', async () => {
    const session = sessionOf('imp');
    session.impersonation = {
      admin: '',
      target: 'bob',
      started_at: '',
      expires_at: '2020-01-01T00:00:00Z',
      reason: '',
    };
    serveSelf('imp', selfRoutes({ 'GET /api/session': () => json(session), 'GET /api/me/signin': () => json(view()) }));
    const r = renderSelf(<MySignInPage />);
    const ro = await findEl(r.container, '[data-msi-readonly]');
    expect(ro).toHaveTextContent('Changes are off while an administrator is signed in as you.');
    await findEl(r.container, '[data-msi-method="yubikey_cert"]');
    expect(acts(r.container)).toEqual([]);
  });

  it('mount roots and the SSH card', async () => {
    serveSelf('bob');
    const r = renderSelf(<MySignInPage />);
    const root = await findEl(r.container, '#signin-root');
    await findEl(root, '[data-msi-method="password"]');
    expect(root.querySelector('#msi-methods')).not.toBeNull();
    const ssh = await findEl(r.container, '#myssh-root [data-ssh-card="bob"]');
    expect(ssh).toHaveTextContent('SSH access');
    // The VPN card (read-only here) and the link to /vpn/.
    await findEl(r.container, '[data-msi-vpn]');
    const link = screen.getByRole('link', { name: 'Add or manage your VPN devices →' });
    expect(link).toHaveAttribute('href', '/vpn/');
    expect(r.container.querySelector('[data-msi-act="vpn-remove"]')).toBeNull();
  });

  it('hostile labels and an unsafe account URL', async () => {
    const methods = view({}, '<img src=x onerror=alert(1)>').methods.map((m) =>
      m.id === 'totp'
        ? { ...m, authenticators: [{ id: 'otp-1', label: 'a\u202eb', created_at: '2026-10-01T10:00:00Z' }] }
        : m
    );
    serveSelf(
      'bob',
      selfRoutes({ 'GET /api/me/signin': () => json(view({ methods, account_url: 'javascript:alert(1)' })) })
    );
    const r = renderSelf(<MySignInPage />);
    const key = await findEl(r.container, '[data-msi-key="pk-1"]');
    expect(key).toHaveTextContent('<img src=x onerror=alert(1)>');
    expect(r.container.querySelector('img')).toBeNull();
    expect(r.container.querySelector('[data-msi-auth="otp-1"]')).toHaveTextContent('a\u202eb');
    expect(r.container.querySelector('[data-msi-add]')).toBeNull();
    expect([...r.container.querySelectorAll('a')].some((a) => /^javascript:/i.test(a.getAttribute('href') || ''))).toBe(
      false
    );
  });

  it('a failed read: Try again; refresh=1 once after a window', async () => {
    let fail = true;
    const s = serveSelf(
      'bob',
      selfRoutes({ 'GET /api/me/signin': () => (fail ? new Response('boom', { status: 500 }) : json(view())) })
    );
    const r = renderSelf(<MySignInPage />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/^Couldn’t load the sign-in methods: /);
    // The other cards still load.
    await findEl(r.container, '[data-msi-hist]');
    fail = false;
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    await findEl(r.container, '[data-msi-method="password"]');
    expect(s.reads('/api/me/signin').every((x) => x.search === '')).toBe(true);
    cleanup();

    // markRefresh: the next read only adds ?refresh=1.
    const s2 = serveSelf('bob');
    let hook: ReturnType<typeof useSelfView> | null = null;
    function Probe() {
      hook = useSelfView();
      return null;
    }
    renderSelf(<Probe />);
    await waitFor(() => expect(s2.reads('/api/me/signin')).toHaveLength(1));
    await act(async () => {
      hook!.markRefresh();
      await hook!.reload();
    });
    await act(async () => {
      await hook!.reload();
    });
    expect(s2.reads('/api/me/signin').map((x) => x.search)).toEqual(['', '?refresh=1', '']);
  });
});
