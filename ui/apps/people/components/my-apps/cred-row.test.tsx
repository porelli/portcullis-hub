/**
 * Plan 9f Task 4: a file-share password row (web/myapps.js credHtml,
 * startFreshAuth, submitProof, credConfirm and revokeCred): the rows by
 * status, Create from the click itself with only the proof sent
 * (TestMyAppsFreshAuthOpener, Review Focus 2), a refusal that opens
 * nothing, Regenerate and Revoke behind Plan 2's confirm, a reload that
 * cancels the flow in progress, and nothing while impersonating.
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { READ_ONLY_REASON } from '@portcullis/ui';
import type { MyApp, MyAppCredential } from '@portcullis/api';
import { CredRow } from './cred-row';
import { MyAppsPage } from './my-apps-page';
import { AXE_RULES, FRESH, app, cred, json, popupHarness, renderPeople, serve, shown, view } from './test-fixtures';

const PW = 'kX4m-9pQr-Tz2w-Hv8n';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-22T12:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const tm = (over: Partial<MyApp> = {}) => app({ id: 'tm', name: 'Time Machine', credentials: [cred()], ...over });

/** The page with one app whose credential reads `status` (a getter: the Hub's answer can change). */
function page(a: () => MyApp, routes: Parameters<typeof serve>[0] = {}, opts: { imp?: boolean } = {}) {
  let reads = 0;
  const s = serve(
    {
      'GET /api/me/apps': () => {
        reads++;
        return json(view({ apps: [a()], fresh_auth: opts.imp ? undefined : FRESH }));
      },
      ...routes,
    },
    opts
  );
  const r = renderPeople(<MyAppsPage />);
  return { ...s, ...r, reads: () => reads };
}

const act = (root: ParentNode, name: string) => root.querySelector<HTMLButtonElement>(`[data-ma-act="${name}"]`);

describe('<CredRow>', () => {
  it('rows by status with their hooks', async () => {
    serve({});
    const rows = [
      cred({ key: 'a', status: 'active' }),
      cred({ key: 'v', status: 'voided', since: '2026-12-20T10:00:00Z' }),
      cred({ key: 'u', status: 'unavailable', info: [] }),
      cred({ key: 'n', status: 'none', since: undefined }),
      cred({ key: 'x', status: 'something_new' as never }),
    ];
    const a = app({ id: 'tm', name: 'Time Machine', fresh_pc_method: 'totp', fresh_refusal: '' });
    const { container } = renderPeople(
      <dl>
        {rows.map((c) => (
          <CredRow key={c.key} app={a} c={c} fa={FRESH} />
        ))}
      </dl>
    );
    const r = await shown(container, '[data-ma-cred][data-ma-key="a"]');
    expect(r.getAttribute('data-ma-app')).toBe('tm');
    expect(r.getAttribute('data-ma-name')).toBe('Time Machine');
    expect(r.getAttribute('data-ma-pc')).toBe('totp');
    expect(r.getAttribute('data-ma-refusal')).toBe('');
    expect(r.getAttribute('data-ma-status-kind')).toBe('active');
    expect(r.querySelector('[data-ma-cred-panel]')).toBeTruthy();
    expect(r.querySelector('[data-ma-cred-status]')!.getAttribute('role')).toBe('status');
    expect(r.querySelector('dt')!.textContent).toBe('File-share password');
    expect(r.textContent).toContain('Password active since');
    expect(act(r, 'cred-regen')!.textContent).toBe('Regenerate…');
    expect(act(r, 'cred-revoke')!.textContent).toBe('Revoke…');
    expect(act(r, 'cred-create')).toBeNull();
    // The info lines in Mono.
    const info = r.querySelector('dl.ma-info')!;
    expect(within(info as HTMLElement).getByText('smb://files.example.org').tagName).toBeTruthy();
    expect(info.textContent).toContain('Username');

    const byKey = (k: string) => container.querySelector<HTMLElement>(`[data-ma-cred][data-ma-key="${k}"]`)!;
    expect(byKey('v').textContent).toContain('Your password was reset by a restore on');
    expect(act(byKey('v'), 'cred-create')!.textContent).toBe('Create password…');
    expect(byKey('u').textContent).toContain(
      "File sharing isn't available for the username bob; ask an administrator."
    );
    expect(byKey('u').querySelector('button')).toBeNull();
    expect(byKey('n').textContent).toContain('No password yet');
    expect(act(byKey('n'), 'cred-create')).toBeTruthy();
    expect(byKey('x').textContent).toContain("Your file-share password's state can't be shown right now.");
    expect(byKey('x').querySelector('button')).toBeNull();
    expect(byKey('x').getAttribute('data-ma-status-kind')).toBe('something_new');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('Create opens the sign-in from the click and posts only the proof', async () => {
    let status: MyAppCredential['status'] = 'none';
    const p = page(
      () => tm({ credentials: [cred({ status, since: status === 'none' ? undefined : '2026-12-22T12:00:00Z' })] }),
      {
        'POST /api/me/apps/tm/credentials/smb_password': () => {
          status = 'active';
          return json({ password: PW, credential: { status: 'active', since: '2026-12-22T12:00:00Z' } });
        },
      }
    );
    const h = popupHarness();
    const create = (await shown(p.container, '[data-ma-act="cred-create"]')) as HTMLButtonElement;
    // fireEvent.click runs React's handler synchronously: the window is open when it returns.
    fireEvent.click(create);
    expect(h.open).toHaveBeenCalledTimes(1);
    const u = await h.prove('code-1');
    // No pc_method for an app without fresh_pc_method.
    expect(u.searchParams.get('pc_method')).toBeNull();
    expect(u.searchParams.get('client_id')).toBe(FRESH.client_id);

    const dlg = await screen.findByRole('dialog');
    expect(dlg.querySelector('[data-ma-pw]')!.textContent).toBe(PW);
    const posts = p.writes();
    expect(posts.length).toBe(1);
    expect(posts[0]!.path).toBe('/api/me/apps/tm/credentials/smb_password');
    const body = JSON.parse(posts[0]!.body) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['code', 'code_verifier', 'nonce']);
    expect(body.code).toBe('code-1');
    expect(body.nonce).toBe(u.searchParams.get('nonce'));
    expect(String(body.code_verifier).length).toBe(86);
    // The cards were read again, and that read didn't drop the password.
    await waitFor(() =>
      expect(p.container.querySelector('[data-ma-cred]')!.getAttribute('data-ma-status-kind')).toBe('active')
    );
    expect(p.reads()).toBe(2);
    expect(screen.getByRole('dialog').querySelector('[data-ma-pw]')!.textContent).toBe(PW);
    fireEvent.click(screen.getByRole('button', { name: "I've saved it" }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.body.textContent).not.toContain(PW);
  });

  it('Create asks for a code only for fresh_pc_method totp', async () => {
    const p = page(() => tm({ fresh_pc_method: 'totp', credentials: [cred({ status: 'none', since: undefined })] }));
    const h = popupHarness();
    fireEvent.click((await shown(p.container, '[data-ma-act="cred-create"]')) as HTMLButtonElement);
    expect(h.open).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(h.popup.location.href).not.toBe(''));
    expect(new URL(h.popup.location.href).searchParams.get('pc_method')).toBe('totp');
    expect(p.container.querySelector('[data-ma-cred-status]')!.textContent).toContain(
      'a code from your authenticator app'
    );
  });

  it('a refusal opens nothing and says why', async () => {
    const why =
      "This needs a stronger sign-in: you don't have a method it accepts yet. Add a security key on your Sign-in page, then reload this page.";
    const p = page(() => tm({ fresh_refusal: why, credentials: [cred({ status: 'none', since: undefined })] }));
    const h = popupHarness();
    const r = await shown(p.container, '[data-ma-cred]');
    expect(r.getAttribute('data-ma-refusal')).toBe(why);
    fireEvent.click(act(r, 'cred-create')!);
    expect(h.open).not.toHaveBeenCalled();
    const alert = await within(r).findByRole('alert');
    expect(alert.textContent).toContain(why);
    expect(p.writes()).toEqual([]);
    await waitFor(() => expect(act(r, 'cred-create')).not.toBeDisabled());
  });

  it('a failed POST shows the Hub text; fresh_auth_required offers Try again', async () => {
    let answer = () => json({ error: 'The file-share service is down right now.', error_kind: 'unavailable' }, 503);
    const p = page(() => tm({ credentials: [cred({ status: 'none', since: undefined })] }), {
      'POST /api/me/apps/tm/credentials/smb_password': () => answer(),
    });
    const h = popupHarness();
    const r = await shown(p.container, '[data-ma-cred]');
    fireEvent.click(act(r, 'cred-create')!);
    await h.prove();
    expect((await within(r).findByRole('alert')).textContent).toContain('The file-share service is down right now');
    await waitFor(() => expect(act(r, 'cred-create')).not.toBeDisabled());
    expect(screen.queryByRole('dialog')).toBeNull();

    // The Hub refuses a missing fresh sign-in with 403 (a 401 is a lost session).
    answer = () => json({ error: 'fresh sign-in required', error_kind: 'fresh_auth_required' }, 403);
    fireEvent.click(act(r, 'cred-create')!);
    await h.prove();
    const alert = await waitFor(() => {
      const a = within(r).getByRole('alert');
      if (!a.textContent!.includes('This needs a fresh sign-in.')) throw new Error('not yet');
      return a;
    });
    const retry = within(alert).getByRole('button', { name: 'Try again' });
    expect(retry.getAttribute('data-ma-act')).toBe('cred-retry');
    h.open.mockClear();
    fireEvent.click(retry);
    expect(h.open).toHaveBeenCalledTimes(1);
  });

  it('Regenerate asks, then signs in from Approve; Cancel sends nothing', async () => {
    const p = page(() => tm(), {
      'POST /api/me/apps/tm/credentials/smb_password': () =>
        json({ password: PW, credential: { status: 'active', since: '2026-12-22T12:00:00Z' } }),
    });
    const h = popupHarness();
    const r = await shown(p.container, '[data-ma-cred]');
    fireEvent.click(act(r, 'cred-regen')!);
    let dlg = await screen.findByRole('alertdialog').catch(() => screen.findByRole('dialog'));
    expect(dlg.textContent).toContain('Regenerate your file-share password for Time Machine?');
    expect(dlg.textContent).toContain(
      'Your Mac will ask for the new password; running backups stop. The old password stops working at once.'
    );
    expect(dlg.textContent).toContain('A fresh sign-in follows.');
    const cancel = document.querySelector<HTMLButtonElement>('[data-ma-act="cred-cancel"]')!;
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    fireEvent.click(cancel);
    await waitFor(() => expect(document.querySelector('[data-ma-act="cred-cancel"]')).toBeNull());
    expect(h.open).not.toHaveBeenCalled();
    expect(p.writes()).toEqual([]);

    fireEvent.click(act(r, 'cred-regen')!);
    dlg = await screen.findByRole('alertdialog').catch(() => screen.findByRole('dialog'));
    const go = document.querySelector<HTMLButtonElement>('[data-ma-act="cred-regen-go"]')!;
    expect(go.textContent).toBe('Regenerate');
    expect(go.querySelector('svg')).toBeTruthy();
    fireEvent.click(go);
    // Opened inside the approve click.
    expect(h.open).toHaveBeenCalledTimes(1);
    await h.prove('code-2');
    await waitFor(() => expect(document.querySelector('[data-ma-pw]')?.textContent).toBe(PW));
    expect(p.writes().length).toBe(1);
    expect(JSON.parse(p.writes()[0]!.body).code).toBe('code-2');
  });

  it('Revoke asks, then Revoking…, then reloads; a failure stays inline', async () => {
    let status: MyAppCredential['status'] = 'active';
    let release: () => void = () => {};
    let fail = false;
    const p = page(() => tm({ credentials: [cred({ status, since: status === 'none' ? undefined : undefined })] }), {
      'DELETE /api/me/apps/tm/credentials/smb_password': () =>
        new Promise<Response>((resolve) => {
          release = () => {
            if (fail) {
              resolve(json({ error: 'Samba did not answer', error_kind: 'unavailable' }, 503));
              return;
            }
            status = 'none';
            resolve(new Response(null, { status: 204 }));
          };
        }),
    });
    const r = await shown(p.container, '[data-ma-cred]');
    fireEvent.click(act(r, 'cred-revoke')!);
    await screen.findByText('Revoke your file-share password for Time Machine?');
    expect(document.body.textContent).toContain(
      'Everything using it loses access at once; you can create a new one later.'
    );
    const cancel = document.querySelector<HTMLButtonElement>('[data-ma-act="cred-cancel"]')!;
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    const go = document.querySelector<HTMLButtonElement>('[data-ma-act="cred-revoke-go"]')!;
    expect(go.textContent).toBe('Revoke');
    expect(go.className).toMatch(/danger/);
    fireEvent.click(go);
    await waitFor(() =>
      expect(r.querySelector('[data-ma-cred-status]')!.textContent).toBe('Revoking… this can take up to 30 seconds.')
    );
    expect(act(r, 'cred-regen')).toBeDisabled();
    expect(act(r, 'cred-revoke')).toBeDisabled();
    expect(p.writes().map((w) => w.method)).toEqual(['DELETE']);
    release();
    await waitFor(() => expect(p.reads()).toBe(2));
    const row = await shown(p.container, '[data-ma-cred][data-ma-status-kind="none"]');
    expect(row.textContent).toContain('No password yet');
    expect(row.querySelector('[data-ma-cred-status]')!.textContent).toBe('');

    // A failure: the Hub's text inline, the buttons back on.
    status = 'active';
    fail = true;
    fireEvent.click(p.container.querySelector<HTMLButtonElement>('[data-ma-act="reload"]')!);
    const r2 = await shown(p.container, '[data-ma-cred][data-ma-status-kind="active"]');
    fireEvent.click(act(r2, 'cred-revoke')!);
    fireEvent.click(await waitFor(() => document.querySelector<HTMLButtonElement>('[data-ma-act="cred-revoke-go"]')!));
    await waitFor(() => expect(act(r2, 'cred-revoke')).toBeDisabled());
    release();
    expect((await within(r2).findByRole('alert')).textContent).toContain('Samba did not answer');
    await waitFor(() => expect(act(r2, 'cred-revoke')).not.toBeDisabled());
  });

  it('a reload cancels the flow in progress', async () => {
    const p = page(() => tm({ credentials: [cred({ status: 'none', since: undefined })] }), {
      'POST /api/me/apps/tm/credentials/smb_password': () => json({ password: PW, credential: { status: 'active' } }),
    });
    const h = popupHarness();
    const r = await shown(p.container, '[data-ma-cred]');
    fireEvent.click(act(r, 'cred-create')!);
    await waitFor(() => expect(h.popup.location.href).not.toBe(''));
    expect(act(r, 'cred-create')).toBeDisabled();
    fireEvent.click(p.container.querySelector<HTMLButtonElement>('[data-ma-act="reload"]')!);
    await waitFor(() => expect(p.reads()).toBe(2));
    // cancelFreshAuth closed the window; the flow ends quietly.
    await waitFor(() => expect(h.popup.closed).toBe(true));
    await waitFor(() => expect(act(r, 'cred-create')).not.toBeDisabled());
    expect(within(r).queryByRole('alert')).toBeNull();
    // A late answer from the closed window is ignored: nothing is posted.
    await h.prove();
    await new Promise((res) => setTimeout(res, 20));
    expect(p.writes()).toEqual([]);
  });

  it('impersonating: the buttons are off and a click opens nothing', async () => {
    const p = page(
      () =>
        tm({
          credentials: [cred({ key: 'a', status: 'active' }), cred({ key: 'n', status: 'none', since: undefined })],
        }),
      {},
      { imp: true }
    );
    const h = popupHarness();
    await shown(p.container, '[data-ma-cred][data-ma-key="n"]');
    await waitFor(() => expect(screen.getAllByText(READ_ONLY_REASON).length).toBeGreaterThan(0));
    const buttons = ['cred-create', 'cred-regen', 'cred-revoke'].map((n) =>
      p.container.querySelector<HTMLButtonElement>(`[data-ma-act="${n}"]`)!
    );
    for (const b of buttons) {
      expect(b).toBeDisabled();
      fireEvent.click(b);
    }
    expect(h.open).not.toHaveBeenCalled();
    expect(document.querySelector('[data-ma-act="cred-cancel"]')).toBeNull();
    expect(p.writes()).toEqual([]);
    expect((await axe(p.container, AXE_RULES)).violations).toEqual([]);
  });
});
