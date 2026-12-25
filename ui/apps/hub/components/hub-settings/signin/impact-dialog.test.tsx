/**
 * Plan 7a Task 3: the who-it-blocks dialog (Plan 2's confirm(), danger)
 * and the control's err slot. The count is of everyone blocked (each
 * person once), one item per app with bold names, clipped at 12 with
 * "and N more" (TestSignInImpactListClipped's UI half); people unknown
 * reads why (Review Focus 3); Cancel has the focus; names are text.
 */
import * as React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { axe } from 'vitest-axe';
import { ApiError, type SignInImpact } from '@portcullis/api';
import { ConfirmProvider } from '@portcullis/ui';
import { askImpact } from './impact-dialog';
import { SignInErr } from './signin-err';
import { setSignInErr } from '../../../lib/hub-settings/signin/guarded';
import { refusalOf } from '../../../lib/hub-settings/refusal';
import { AXE_RULES } from '../../../test/test-render';
import { PASSWORD_IMPACT } from '../../../test/fixtures/signin';

afterEach(cleanup);

function open(imp: SignInImpact, key: string, title: string, applyLabel: string) {
  let result: Promise<boolean> | undefined;
  const view = render(
    <ConfirmProvider>
      <button type="button" onClick={() => (result = askImpact({ imp, key, title, applyLabel }))}>
        Go
      </button>
    </ConfirmProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: 'Go' }));
  return { ...view, result: () => result! };
}

describe('<ImpactDialog>', () => {
  it('lists who is blocked with Cancel focused', async () => {
    const { result } = open(PASSWORD_IMPACT, 'method:password', 'Switch off Password?', 'Switch off anyway');
    const dlg = await screen.findByRole('dialog');
    expect(dlg.closest('[data-signin-impact]')).not.toBeNull();
    expect(screen.getByRole('heading', { name: 'Switch off Password?' })).toBeTruthy();
    const body = dlg.querySelector('[data-signin-confirm="method:password"]')!;
    expect(body).not.toBeNull();
    // Each person once: bob is blocked in both apps.
    expect(body.querySelector('p')!.textContent).toBe('3 people would no longer be able to sign in:');
    const items = [...body.querySelectorAll('li')].map((li) => li.textContent);
    expect(items).toEqual([
      'Jellyfin: bob (password only) · dave (password only)',
      'Mealie: bob (password only) · erin (password only)',
    ]);
    const bold = [...body.querySelectorAll('li')][0]!.querySelectorAll('b, strong');
    expect([...bold].map((b) => b.textContent)).toEqual(['Jellyfin', 'bob', 'dave']);
    expect(body.textContent).toContain('Nothing changes until you apply.');
    expect(body.textContent).not.toContain("isn't known");

    const cancel = document.querySelector('[data-signin-action="impact-cancel"]') as HTMLElement;
    const apply = document.querySelector('[data-signin-action="impact-apply"]') as HTMLElement;
    expect(cancel.textContent).toBe('Cancel');
    expect(apply.textContent).toBe('Switch off anyway');
    expect(apply.className).toContain('bg-danger');
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    expect((await axe(document.body, AXE_RULES)).violations).toEqual([]);

    fireEvent.click(cancel);
    await expect(result()).resolves.toBe(false);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('a long list shows 12 names and "and N more" beside the full count; names are text', async () => {
    const imp: SignInImpact = {
      affected: [
        {
          kind: 'core',
          instance: 'portal',
          name: 'Portal',
          blocked: Array.from({ length: 20 }, (_, i) => ({ user: 'user' + i, why: 'synced passkey only' })),
        },
        { kind: 'instance', instance: 'x', name: '<img src=x onerror=alert(1)>', blocked: [{ user: 'bob<b>', why: '"; rm -rf /' }] },
      ],
      unknown: '',
    };
    const { result } = open(imp, 'default', 'Make Passkey the default?', 'Apply anyway');
    const dlg = await screen.findByRole('dialog');
    const body = dlg.querySelector('[data-signin-confirm="default"]')!;
    expect(body.querySelector('p')!.textContent).toBe('21 people would no longer be able to sign in:');
    const [portal, hostile] = [...body.querySelectorAll('li')];
    expect(portal!.textContent).toContain('user11 (synced passkey only) · and 8 more');
    expect(portal!.textContent).not.toContain('user12');
    expect(portal!.querySelectorAll('b, strong')).toHaveLength(13);
    expect(hostile!.textContent).toBe('<img src=x onerror=alert(1)>: bob<b> ("; rm -rf /)');
    expect(dlg.querySelector('img')).toBeNull();
    expect((document.querySelector('[data-signin-action="impact-apply"]') as HTMLElement).textContent).toBe('Apply anyway');
    fireEvent.click(document.querySelector('[data-signin-action="impact-apply"]')!);
    await expect(result()).resolves.toBe(true);
  });

  it('people unknown says why, and that applying anyway is allowed', async () => {
    const why = "the people inventory hasn't been read since the Hub started (it refreshes within a minute).";
    open({ affected: [], unknown: why }, 'default', 'Make Passkey the default?', 'Apply anyway');
    const dlg = await screen.findByRole('dialog');
    const body = dlg.querySelector('[data-signin-confirm="default"]')!;
    expect(body.textContent).not.toContain('would no longer');
    expect([...body.querySelectorAll('p')].map((p) => p.textContent)).toEqual([
      "Who this change blocks isn't known: " + why,
      'Applying it anyway is allowed.',
      'Nothing changes until you apply.',
    ]);
    expect((await axe(document.body, AXE_RULES)).violations).toEqual([]);
  });

  it('the err slot shows a refusal at its control (in_use with its users)', async () => {
    const client = new QueryClient();
    const { container } = render(
      <QueryClientProvider client={client}>
        <SignInErr errKey="default" />
        <SignInErr errKey="method:password" />
      </QueryClientProvider>
    );
    expect(container.querySelector('[data-signin-err]')).toBeNull();
    act(() => setSignInErr(client, 'default', refusalOf(new ApiError('no sign-in template nope', 404))));
    const err = await waitFor(() => {
      const e = container.querySelector('[data-signin-err="default"]');
      expect(e).not.toBeNull();
      return e!;
    });
    expect(err.getAttribute('role')).toBe('alert');
    expect(err.textContent).toBe('no sign-in template nope');

    const inUse = new ApiError('Password is needed by an enabled template', 409, 'in_use');
    inUse.by = [{ kind: 'template', id: 'family' }];
    act(() => setSignInErr(client, 'method:password', refusalOf(inUse)));
    const slot = await waitFor(() => {
      const e = container.querySelector('[data-signin-err="method:password"]');
      expect(e).not.toBeNull();
      return e!;
    });
    expect(slot.querySelector('[data-in-use]')).not.toBeNull();
    expect(slot.textContent).toContain('Sign-in template family');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    act(() => setSignInErr(client, 'default', null));
    await waitFor(() => expect(container.querySelector('[data-signin-err="default"]')).toBeNull());
    expect(container.querySelector('[data-signin-err="method:password"]')).not.toBeNull();
  });
});
