import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { screen, within, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { UserMenu } from './user-menu';
import { SignOutForm } from '../people/sign-out';
import { makeSession, mockApi, json, renderWithSession, IMPERSONATING } from '../../test/session-fixture';

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

// next.config.ts's trailingSlash: true, as the build sets it for next/link.
beforeAll(() => {
  process.env.__NEXT_TRAILING_SLASH = '1';
});
afterAll(() => {
  delete process.env.__NEXT_TRAILING_SLASH;
});

afterEach(() => {
  cleanup();
  document.querySelectorAll('form[data-imp-signout]').forEach((f) => f.remove());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderMenu(over: Parameters<typeof makeSession>[0] = {}, routes: Parameters<typeof mockApi>[0] = {}) {
  const session = makeSession({ listener: 'people', domain: 'example.org', user: 'a<b', ...over });
  mockApi({ 'GET /api/session': () => json(session), ...routes });
  return renderWithSession(
    <main>
      <UserMenu user={session.user} signOut={<SignOutForm variant="menuitem" />} />
    </main>
  );
}

describe('UserMenu', () => {
  it('Your page, Your sign-in methods, Sign out', async () => {
    renderMenu();
    const who = await screen.findByRole('button', { name: /a<b/ });
    expect(who).toHaveAttribute('id', 'who');
    expect(who).toHaveAttribute('aria-haspopup', 'menu');
    expect(who).toHaveAttribute('title', 'Signed in as a<b');
    expect(who.querySelector('#who-name')!.textContent).toBe('a<b');
    expect(who.style.minHeight).toBe('var(--pc-touch)');

    await userEvent.click(who);
    const menu = await screen.findByRole('menu');
    const heading = within(menu).getByText(/Signed in as/);
    expect(heading).toHaveTextContent('Signed in as a<b');
    expect(heading.querySelector('strong')!.textContent).toBe('a<b');

    const items = within(menu).getAllByRole('menuitem');
    expect(items.map((i) => i.textContent)).toEqual(['Your page', 'Your sign-in methods', 'Sign out']);
    expect(items[0]).toHaveAttribute('href', '/people/?name=a%3Cb');
    expect(items[1]).toHaveAttribute('href', '/signin/');
    expect(within(menu).getByRole('separator')).toBeInTheDocument();

    // TestNavSignOut's markup: a POST form, text/plain, no fields.
    const out = items[2]!;
    expect(out).toHaveAttribute('id', 'pn-sign-out');
    const form = out.closest('form')!;
    expect(form).toHaveAttribute('method', 'post');
    expect(form).toHaveAttribute('action', 'https://auth.example.org/oauth2/sign_out');
    expect(form).toHaveAttribute('enctype', 'text/plain');
    expect(form).toHaveAttribute('data-pn-signout');
    expect(form.querySelector('input')).toBeNull();
    expect(document.querySelector('img, script:not([src])')).toBeNull();

    // Radix portals the menu to document.body, outside <main>: no region rule.
    const results = await axe(document.body, {
      rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
    });
    expect(results.violations).toEqual([]);
  });

  it('while impersonating: Stop and sign out, ends signing in as <target> first', async () => {
    const submit = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {});
    let status = 500;
    let gate: Promise<void> = Promise.resolve();
    renderMenu(
      { user: 'bob', impersonation: { ...IMPERSONATING, target: '<img src=x>' } },
      {
        'POST /api/me/impersonation/stop': async () => {
          await gate;
          return status === 500 ? json({ error: 'down' }, 500) : json({ error: 'no running impersonation' }, 404);
        },
      }
    );
    await userEvent.click(await screen.findByRole('button', { name: /bob/ }));
    const menu = await screen.findByRole('menu');
    const out = within(menu).getByRole('menuitem', { name: /Stop and sign out/ });
    expect(out).toHaveAttribute('id', 'pn-sign-out');
    expect(out).toHaveTextContent('ends signing in as <img src=x> first');
    expect(document.querySelector('img')).toBeNull();

    // A failed Stop: the menu stays open with the reason, nothing posted.
    await userEvent.click(out);
    expect(await within(menu).findByRole('alert')).toHaveTextContent('Couldn’t stop: down. Try again.');
    expect(submit).not.toHaveBeenCalled();
    // Radix portals the menu to document.body, outside <main>: no region rule.
    const results = await axe(document.body, {
      rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
    });
    expect(results.violations).toEqual([]);

    // Already ended, and the menu closed while Stop was running: the sign-out is still posted.
    status = 404;
    let answer!: () => void;
    const held = new Promise<void>((resolve) => (answer = resolve));
    gate = held;
    await userEvent.click(within(menu).getByRole('menuitem', { name: /Stop and sign out/ }));
    await userEvent.keyboard('{Escape}');
    await vi.waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    answer();
    await vi.waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    const posted = submit.mock.contexts[0] as HTMLFormElement;
    expect(posted.isConnected).toBe(true);
    expect(posted.getAttribute('action')).toBe('https://auth.example.org/oauth2/sign_out');
    expect(posted.getAttribute('enctype')).toBe('text/plain');
  });

  it('on the Hub, impersonating with no usable people_url: Sign out says the impersonation keeps running', async () => {
    renderMenu({ listener: 'hub', user: 'bob', people_url: '', impersonation: IMPERSONATING });
    await userEvent.click(await screen.findByRole('button', { name: /bob/ }));
    const menu = await screen.findByRole('menu');
    const out = within(menu).getByRole('menuitem', { name: /Sign out/ });
    expect(out).toHaveAttribute('id', 'pn-sign-out');
    expect(out.querySelector('[data-pn-signout-hint]')).toHaveTextContent(
      `Signing in as ${IMPERSONATING.target} keeps running until it ends. Stop it on the people page.`
    );
    const results = await axe(document.body, {
      rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
    });
    expect(results.violations).toEqual([]);
  });
});
