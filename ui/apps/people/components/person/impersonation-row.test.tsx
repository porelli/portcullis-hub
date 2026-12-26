/**
 * Plan 9b Task 7: the sign-in-as row (TestSignInAsMaxMinutes,
 * TestSignInAsRunningAndStartAgain): the offer with max minutes, the
 * running line and Stop, the burned start and Start again, the refusal.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { ConfirmProvider } from '@portcullis/ui';
import type { PersonSignIn } from '@portcullis/api';
import { json, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';
import { ImpersonationRow } from './impersonation-row';
import { startRecord } from '../../lib/person/impersonation';
import { NO_HELP, signinView } from '../../test/signin-fixtures';
import { SESSIONS, findEl } from '../../test/person-fixtures';

const AXE_RULES = { rules: { 'color-contrast': { enabled: false } } };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-12T14:13:30Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

const RUN = {
  id: 'imp-1',
  admin: 'alice',
  person: 'bob',
  reason: 'checking his calendar sync',
  started: '2026-11-12T14:02:00Z',
  until: '2026-11-12T14:32:00Z',
  ended: null,
  how: '',
} as unknown as NonNullable<PersonSignIn['impersonation']>;

const IMP = { ...NO_HELP, impersonate: true };

/** The row over a view the test can change (reload reads it again). */
function Harness({ views }: { views: { current: PersonSignIn } }) {
  const [, bump] = React.useState(0);
  return (
    <ConfirmProvider>
      <ImpersonationRow view={views.current} user="bob" reload={() => bump((n) => n + 1)} />
    </ConfirmProvider>
  );
}

describe('<ImpersonationRow>', () => {
  it('max minutes from the view, 30 without', async () => {
    mockApi({ 'GET /api/session': () => json(SESSIONS.alice) });
    let r = renderWithSession(<Harness views={{ current: signinView({ can: IMP, max_minutes: 12 }) }} />);
    const row = await findEl(r.container, '[data-msi-imp]');
    expect(row.querySelector('[data-msi-act="imp-open"]')).toHaveTextContent('Sign in as bob…');
    expect(row).toHaveTextContent(
      'asks for your YubiKey and a reason · ends after at most 12 min · your own session ends · bob sees it in their history and at their next sign-in'
    );
    expect((await axe(r.container, AXE_RULES)).violations).toEqual([]);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const open = row.querySelector<HTMLElement>('[data-msi-act="imp-open"]')!;
    await waitFor(() => expect(open).not.toBeDisabled());
    await user.click(open);
    expect(await screen.findByRole('dialog', { name: 'Sign in as bob' })).toHaveTextContent('at most 12 minutes');
    cleanup();

    r = renderWithSession(<Harness views={{ current: signinView({ can: IMP, max_minutes: 0 }) }} />);
    expect(await findEl(r.container, '[data-msi-imp]')).toHaveTextContent('ends after at most 30 min');
  });

  it('running line, Stop asks, burned start offers Start again', async () => {
    const stops: unknown[] = [];
    const views = { current: signinView({ can: IMP, impersonation: RUN }) };
    mockApi({
      'GET /api/session': () => json(SESSIONS.alice),
      'POST /api/directory/users/bob/impersonation/stop': async (r) => {
        stops.push(await r.json());
        views.current = signinView({ can: IMP, impersonation: null });
        return stops.length === 1 ? json({}) : json({ error: 'not running' }, 404);
      },
    });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    let r = renderWithSession(<Harness views={views} />);
    const running = await findEl(r.container, '[data-msi-imp-running]');
    expect(running.querySelector('[data-msi-imp-line]')!.textContent).toBe(
      'alice is signed in as bob since 14:02 UTC · reason “checking his calendar sync” · 19 min left (until 14:32 UTC)'
    );
    expect(r.container.querySelector('[data-msi-imp]')).toBeNull();
    expect(r.container.querySelector('[data-msi-imp-notice]')).toBeNull();
    expect((await axe(r.container, AXE_RULES)).violations).toEqual([]);

    // Stop asks; Cancel sends nothing; Stop sends it and the row reads again.
    const stop = running.querySelector<HTMLElement>('[data-msi-act="imp-stop"]')!;
    await waitFor(() => expect(stop).not.toBeDisabled());
    await user.click(stop);
    const dlg = await screen.findByRole('dialog', { name: 'Stop alice signing in as bob?' });
    expect(dlg).toHaveTextContent('The session as bob ends at once.');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(stops).toEqual([]);
    await user.click(stop);
    await screen.findByRole('dialog');
    await user.click(screen.getByRole('button', { name: 'Stop' }));
    await waitFor(() => expect(stops).toEqual([{}]));
    await waitFor(() => expect(r.container.querySelector('[data-msi-imp-running]')).toBeNull());
    expect(r.container.querySelector('[data-msi-imp]')).not.toBeNull();
    expect(r.container).toHaveTextContent('Stopped.');
    cleanup();

    // Burned: this tab's start is the running one. Start again stops it
    // without a dialog (a 404 counts as done), forgets it, opens the dialog.
    views.current = signinView({ can: IMP, impersonation: RUN });
    startRecord.set({ user: 'bob', id: 'imp-1' });
    r = renderWithSession(<Harness views={views} />);
    const notice = await findEl(r.container, '[data-msi-imp-notice]');
    expect(notice).toHaveAttribute('role', 'alert');
    expect(notice).toHaveTextContent(
      'That start link was already used or didn’t work, so you weren’t signed in as bob.'
    );
    expect(r.container.querySelector('[data-msi-imp-running]')).not.toBeNull();
    const again = notice.querySelector<HTMLElement>('[data-msi-act="imp-again"]')!;
    await waitFor(() => expect(again).not.toBeDisabled());
    await user.click(again);
    expect(await screen.findByRole('dialog', { name: 'Sign in as bob' })).toBeInTheDocument();
    expect(stops).toHaveLength(2);
    expect(startRecord.get()).toBeNull();
    cleanup();

    // A stored start for another run (or another person) is forgotten, no notice.
    views.current = signinView({ can: IMP, impersonation: RUN });
    startRecord.set({ user: 'bob', id: 'imp-0' });
    r = renderWithSession(<Harness views={views} />);
    await findEl(r.container, '[data-msi-imp-running]');
    expect(r.container.querySelector('[data-msi-imp-notice]')).toBeNull();
    await waitFor(() => expect(startRecord.get()).toBeNull());
  });

  it('refusal shown with the lock; no offer', async () => {
    mockApi({ 'GET /api/session': () => json(SESSIONS.alice) });
    let r = renderWithSession(
      <Harness
        views={{
          current: signinView({
            can: NO_HELP,
            impersonate_refusal: 'administrators can’t be signed in as',
            impersonate_refusal_code: 'target_admin',
          }),
        }}
      />
    );
    const ref = await findEl(r.container, '[data-msi-imp-refusal]');
    expect(ref).toHaveTextContent('Signing in as bob isn’t possible: bob is an administrator.');
    expect(ref.querySelector('.locked9 svg')).not.toBeNull();
    expect(r.container.querySelector('[data-msi-imp]')).toBeNull();
    expect(r.container.querySelector('[data-msi-act="imp-open"]')).toBeNull();
    cleanup();

    // A helper's view: nothing at all.
    r = renderWithSession(<Harness views={{ current: signinView({ can: NO_HELP }) }} />);
    await waitFor(() => expect(r.container.querySelector('[data-msi-imp], [data-msi-imp-refusal]')).toBeNull());
    expect(r.container.textContent).toBe('');
  });
});
