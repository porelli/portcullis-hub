/**
 * Plan 9b Task 7: "Sign in as <u>" (TestSignInAsDialog): the reason is
 * checked, the fresh sign-in opens in the click, the POST, the stored
 * start and the top window; a coded refusal inline; a non-https start
 * link refused; Esc during the popup cancels it.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as React from 'react';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { cancelFreshAuth } from '@portcullis/ui';
import { json, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';
import { ImpersonationDialog } from './impersonation-dialog';
import { IMP_KEY, topWindow } from '../../lib/person/impersonation';
import { signinView } from '../../test/signin-fixtures';
import { SESSIONS } from '../../test/person-fixtures';
import { fakePopup } from '../../test/fresh-popup';

const cancel = vi.fn();
vi.mock('@portcullis/ui', async (orig) => {
  const m = await orig<typeof import('@portcullis/ui')>();
  return {
    ...m,
    cancelFreshAuth: () => {
      cancel();
      m.cancelFreshAuth();
    },
  };
});

const AXE_RULES = { rules: { 'color-contrast': { enabled: false } } };
const NEXT = 'https://auth.example.org/realms/portcullis/portcullis-impersonate/start?id=imp-7';

afterEach(() => {
  cancelFreshAuth();
  cleanup();
  cancel.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

function Harness({ closed }: { closed?: (o: boolean) => void }) {
  const [open, setOpen] = React.useState(true);
  return (
    <ImpersonationDialog
      user="bob"
      maxMinutes={20}
      freshAuth={signinView().fresh_auth}
      open={open}
      onOpenChange={(o) => {
        closed?.(o);
        setOpen(o);
      }}
    />
  );
}

function serve(answer: () => Response) {
  const bodies: unknown[] = [];
  mockApi({
    'GET /api/session': () => json(SESSIONS.alice),
    'POST /api/directory/users/bob/impersonation': async (r) => {
      bodies.push(await r.json());
      return answer();
    },
  });
  return bodies;
}

describe('<ImpersonationDialog>', () => {
  it('reason checked, fresh sign-in in the click, POST and the top window', async () => {
    const bodies = serve(() => json({ id: 'imp-7', next: NEXT, until: '2026-12-22T12:20:00Z' }));
    const assign = vi.spyOn(topWindow, 'assign').mockImplementation(() => {});
    const { open, answer } = fakePopup();
    const user = userEvent.setup();
    renderWithSession(<Harness />);
    const dlg = await screen.findByRole('dialog', { name: 'Sign in as bob' });
    expect(dlg).toHaveTextContent('You open bob’s apps as them for at most 20 minutes.');
    expect(dlg).toHaveTextContent(
      'Then sign in again in a small window with a YubiKey touch (a security key or a YubiKey certificate).'
    );
    expect(document.activeElement).toHaveTextContent('Cancel');
    const reason = dlg.querySelector<HTMLInputElement>('#msi-imp-reason')!;
    expect(reason).toHaveAttribute('data-msi-imp-reason');
    expect(reason).toHaveAttribute('maxlength', '200');
    const go = dlg.querySelector<HTMLButtonElement>('[data-msi-imp="go"]')!;
    expect(dlg.querySelector('[data-msi-imp-status]')).toHaveAttribute('role', 'status');
    expect((await axe(dlg, AXE_RULES)).violations).toEqual([]);

    // "ok" keeps Continue disabled and Enter does nothing (two lines: the
    // input keeps one line; reasonProblem's own test has the rest).
    await user.type(reason, 'ok');
    expect(go).toBeDisabled();
    expect(dlg).toHaveTextContent('Type a reason (3–200 characters, one line).');
    expect(reason).toHaveAttribute('aria-invalid', 'true');
    await user.type(reason, '{Enter}');
    expect(open).not.toHaveBeenCalled();

    // Continue: the popup opens in the click.
    await user.clear(reason);
    await user.type(reason, 'checking his calendar sync');
    expect(go).not.toBeDisabled();
    let inClick = false;
    const seen = (ev: Event) => {
      if (ev.target === go) inClick = open.mock.calls.length === 1;
    };
    window.addEventListener('click', seen);
    await user.click(go);
    window.removeEventListener('click', seen);
    expect(inClick).toBe(true);
    expect(bodies).toEqual([]);
    expect(dlg.querySelector('[data-msi-imp-status]')).toHaveTextContent(
      'Sign in again in the sign-in window to continue…'
    );

    // The proof: the POST, the stored start, the top window.
    await answer('c0de');
    await waitFor(() => expect(assign).toHaveBeenCalledWith(NEXT));
    expect(bodies).toHaveLength(1);
    const b = bodies[0] as Record<string, unknown>;
    expect(b).toMatchObject({ reason: 'checking his calendar sync', code: 'c0de' });
    expect(Object.keys(b).sort()).toEqual(['code', 'code_verifier', 'nonce', 'reason']);
    expect(JSON.parse(sessionStorage.getItem(IMP_KEY)!)).toEqual({ user: 'bob', id: 'imp-7' });
    expect(dlg.querySelector('[data-msi-imp-status]')).toHaveTextContent('Opening bob’s portal…');
  });

  it('Esc during the popup cancels it', async () => {
    serve(() => json({}));
    fakePopup();
    const closed: boolean[] = [];
    const user = userEvent.setup();
    renderWithSession(<Harness closed={(o) => closed.push(o)} />);
    const dlg = await screen.findByRole('dialog');
    await user.type(dlg.querySelector<HTMLInputElement>('#msi-imp-reason')!, 'checking his calendar sync{Enter}');
    cancel.mockReset();
    await user.keyboard('{Escape}');
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(closed).toEqual([false]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('a coded refusal is inline; a non-https next is refused', async () => {
    let answerWith = () =>
      new Response(JSON.stringify({ error: 'administrators can’t be signed in as' }), {
        status: 409,
        headers: { 'Content-Type': 'application/json', 'X-Portcullis-Error-Code': 'target_admin' },
      });
    serve(() => answerWith());
    const assign = vi.spyOn(topWindow, 'assign').mockImplementation(() => {});
    const { answer } = fakePopup();
    const user = userEvent.setup();
    renderWithSession(<Harness />);
    const dlg = await screen.findByRole('dialog');
    const reason = dlg.querySelector<HTMLInputElement>('#msi-imp-reason')!;
    await user.type(reason, 'checking his calendar sync');
    const go = dlg.querySelector<HTMLButtonElement>('[data-msi-imp="go"]')!;
    await user.click(go);
    await answer();
    const st = () => dlg.querySelector('[data-msi-imp-status]')!;
    await waitFor(() => expect(st()).toHaveTextContent('Signing in as bob isn’t possible: bob is an administrator.'));
    expect(st()).toHaveClass('text-warn-text');
    expect(go).not.toBeDisabled();

    // No code: the Hub's text.
    answerWith = () => json({ error: 'something else' }, 500);
    await user.click(go);
    await answer();
    await waitFor(() => expect(st()).toHaveTextContent('something else'));

    // A start link that isn't https, on an https page.
    vi.spyOn(topWindow, 'protocol').mockReturnValue('https:');
    answerWith = () => json({ id: 'imp-8', next: 'http://evil.example/start', until: '2026-12-22T12:20:00Z' });
    await user.click(go);
    await answer();
    await waitFor(() => expect(st()).toHaveTextContent('The Hub answered no start link: try again.'));
    expect(assign).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(IMP_KEY)).toBeNull();
  });
});
