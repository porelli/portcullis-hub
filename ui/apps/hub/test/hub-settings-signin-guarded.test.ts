/**
 * Plan 7a Task 3: ask the Hub first (TestSignInConfirmThenApply, case for
 * case). A method switched off, a default pick and a core-page pick POST
 * their draft to /api/signin/impact: nobody blocked → applied at once;
 * someone blocked or people unknown → the dialog, and nothing changes
 * until it's approved; Cancel changes nothing; a draft the Hub refuses is
 * shown at the control's err slot and opens no dialog. A refused apply
 * reads the view again.
 */
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { act, cleanup, fireEvent, renderHook, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api, unwrap, type SignInChange, type SignInDraft, type SignInImpact } from '@portcullis/api';
import { ConfirmProvider } from '@portcullis/ui';
import { blocksAnyone, useGuarded, useSignInErr, type GuardResult } from '../lib/hub-settings/signin/guarded';
import { SIGNIN_KEY, useSignIn } from '../lib/hub-settings/signin/queries';
import { askImpact } from '../components/hub-settings/signin/impact-dialog';
import { json, mockApi } from '../../../packages/ui/test/session-fixture';
import { signinView } from './fixtures/signin';

afterEach(() => {
  cleanup();
});

type Call = { method: string; path: string; body?: unknown };

function serve(impact: SignInImpact | Response) {
  const calls: Call[] = [];
  const log = async (req: Request) => {
    const text = req.method === 'GET' ? '' : await req.clone().text();
    calls.push({ method: req.method, path: new URL(req.url).pathname, body: text ? JSON.parse(text) : undefined });
  };
  mockApi({
    'POST /api/signin/impact': async (req) => {
      await log(req);
      return impact instanceof Response ? impact.clone() : json(impact);
    },
    'PUT /api/signin/default': async (req) => {
      await log(req);
      return json({ view: signinView({ default: 'passkey' }), restarts: [], warnings: [] } satisfies SignInChange);
    },
    'PUT /api/signin/core/hub': async (req) => {
      await log(req);
      return json({ error: 'refused: the last administrators sign in with it' }, 409);
    },
    'GET /api/signin': async (req) => {
      await log(req);
      return json(signinView());
    },
    'GET /api/nav-counts': () => json({}),
    'GET /api/settings/attention': () => json({}),
  });
  return calls;
}

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client }, React.createElement(ConfirmProvider, null, children));
  const hook = renderHook(
    () => ({
      guarded: useGuarded(askImpact),
      view: useSignIn(),
      err: { def: useSignInErr('default'), hub: useSignInErr('core:hub') },
    }),
    { wrapper }
  );
  return { client, hook };
}

const putDefault = (template: string) => async () =>
  unwrap<SignInChange>(await api.PUT('/api/signin/default', { body: { template } }));
const putCore = (template: string) => async () =>
  unwrap<SignInChange>(await api.PUT('/api/signin/core/{key}', { params: { path: { key: 'hub' } }, body: { template } }));

const change = (key: string, draft: SignInDraft, apply: () => Promise<SignInChange | null>) => ({
  key,
  draft,
  apply,
  dialog: { title: 'Make Passkey the default?', applyLabel: 'Apply anyway' },
});

const PORTAL_BOB: SignInImpact = {
  affected: [{ kind: 'core', instance: 'portal', name: 'Portal', blocked: [{ user: 'bob', why: 'synced passkey only' }] }],
  unknown: '',
};

/** The calls but the view's reads (the hook observes ['signin'], as the section does). */
const paths = (calls: Call[]) => calls.map((c) => `${c.method} ${c.path}`).filter((p) => p !== 'GET /api/signin');
const reads = (calls: Call[]) => calls.filter((c) => c.method === 'GET' && c.path === '/api/signin').length;

describe('useGuarded', () => {
  it('nobody blocked applies at once; blocked or unknown asks; Cancel changes nothing; a refused draft is shown at the control', async () => {
    expect(blocksAnyone({ affected: [], unknown: '' })).toBe(false);
    expect(blocksAnyone(PORTAL_BOB)).toBe(true);
    expect(blocksAnyone({ affected: [], unknown: 'x' })).toBe(true);

    // Nobody: the impact, then the change, no dialog.
    {
      const calls = serve({ affected: [], unknown: '' });
      const { client, hook } = setup();
      await waitFor(() => expect(hook.result.current.view.data).toBeTruthy());
      let r: GuardResult | undefined;
      await act(async () => {
        r = await hook.result.current.guarded(change('default', { default: 'strong' }, putDefault('strong')));
      });
      expect(r).toBe('applied');
      expect(paths(calls)).toEqual(['POST /api/signin/impact', 'PUT /api/signin/default']);
      expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ default: 'strong' });
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(client.getQueryData(SIGNIN_KEY)).toEqual(signinView({ default: 'passkey' }));
      cleanup();
    }

    // Blocked: only the impact asked, the dialog open; Apply runs the change.
    {
      const calls = serve(PORTAL_BOB);
      const { hook } = setup();
      let p!: Promise<GuardResult>;
      act(() => {
        p = hook.result.current.guarded(change('default', { default: 'strong' }, putDefault('strong')));
      });
      const dlg = await screen.findByRole('dialog');
      expect(paths(calls)).toEqual(['POST /api/signin/impact']);
      expect(dlg.textContent).toContain('1 person would no longer be able to sign in:');
      expect(dlg.textContent).toContain('Portal: bob (synced passkey only)');
      expect(dlg.querySelector('[data-signin-confirm="default"]')).not.toBeNull();
      calls.length = 0;
      fireEvent.click(document.querySelector('[data-signin-action="impact-apply"]')!);
      await expect(p).resolves.toBe('applied');
      expect(paths(calls)).toEqual(['PUT /api/signin/default']);
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      cleanup();
    }

    // Cancel: nothing sent after the impact, nothing shown.
    {
      const calls = serve(PORTAL_BOB);
      const { hook } = setup();
      let p!: Promise<GuardResult>;
      act(() => {
        p = hook.result.current.guarded(change('core:hub', { core_page: 'hub', core: '' }, putCore('')));
      });
      await screen.findByRole('dialog');
      calls.length = 0;
      fireEvent.click(document.querySelector('[data-signin-action="impact-cancel"]')!);
      await expect(p).resolves.toBe('cancelled');
      expect(calls).toEqual([]);
      expect(hook.result.current.err.hub).toBeUndefined();
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      cleanup();
    }

    // People unknown: it asks too.
    {
      const calls = serve({ affected: [], unknown: "the sign-in methods of bob aren't known" });
      const { hook } = setup();
      let p!: Promise<GuardResult>;
      act(() => {
        p = hook.result.current.guarded(
          change('method:passkey_synced', { method: 'passkey_synced', on: false }, putDefault('x'))
        );
      });
      const dlg = await screen.findByRole('dialog');
      expect(paths(calls)).toEqual(['POST /api/signin/impact']);
      expect(dlg.textContent).toContain("Who this change blocks isn't known: the sign-in methods of bob aren't known");
      fireEvent.click(document.querySelector('[data-signin-action="impact-cancel"]')!);
      await expect(p).resolves.toBe('cancelled');
      cleanup();
    }

    // A refused draft: shown at the control, no dialog, no change; the
    // view is read again (the control goes back to what the Hub holds).
    {
      const calls = serve(json({ error: 'no sign-in template nope' }, 404));
      const { hook } = setup();
      await waitFor(() => expect(hook.result.current.view.data).toBeTruthy());
      const before = reads(calls);
      let r: GuardResult | undefined;
      await act(async () => {
        r = await hook.result.current.guarded(change('default', { default: 'nope' }, putDefault('nope')));
      });
      expect(r).toBe('refused');
      expect(paths(calls)).toEqual(['POST /api/signin/impact']);
      expect(screen.queryByRole('dialog')).toBeNull();
      await waitFor(() => expect(hook.result.current.err.def?.text).toBe('no sign-in template nope'));
      await waitFor(() => expect(reads(calls)).toBe(before + 1));
      cleanup();
    }

    // A refused change: at the control, and the view is read again.
    {
      const calls = serve({ affected: [], unknown: '' });
      const { hook } = setup();
      await waitFor(() => expect(hook.result.current.view.data).toBeTruthy());
      const before = reads(calls);
      let r: GuardResult | undefined;
      await act(async () => {
        r = await hook.result.current.guarded(change('core:hub', { core_page: 'hub', core: 'family' }, putCore('family')));
      });
      expect(r).toBe('refused');
      await waitFor(() => expect(hook.result.current.err.hub?.text).toBe('refused: the last administrators sign in with it'));
      await waitFor(() => expect(reads(calls)).toBe(before + 1));
      expect(paths(calls)).toEqual(['POST /api/signin/impact', 'PUT /api/signin/core/hub']);

      // The next try clears the old refusal first.
      await act(async () => {
        await hook.result.current.guarded(change('core:hub', { core_page: 'hub', core: 'family' }, async () => null));
      });
      await waitFor(() => expect(hook.result.current.err.hub).toBeUndefined());
    }
  });
});
