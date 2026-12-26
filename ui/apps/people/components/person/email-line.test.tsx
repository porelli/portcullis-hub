/**
 * Plan 9b Task 4: the email line (web/directory.js emailVerifyHtml,
 * sendEmailCode / confirmEmailCode, the Mark verified confirm).
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { ConfirmProvider } from '@portcullis/ui';
import {
  IMPERSONATING,
  json,
  makeSession,
  mockApi,
  renderWithSession,
} from '../../../../packages/ui/test/session-fixture';
import { EmailLine } from './email-line';
import { ALL, BOB, NONE, SESSIONS, findEl } from '../../test/person-fixtures';

const AXE_RULES = { rules: { 'color-contrast': { enabled: false } } };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-22T09:30:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('<EmailLine>', () => {
  it('send, code, confirm, wrong code; mark verified asks', async () => {
    const posts: string[] = [];
    let confirmAnswer: () => Response = () => json({ attempts_left: 2 }, 400);
    mockApi({
      'GET /api/session': () => json(SESSIONS.bob),
      'POST /api/me/email/verify': () => {
        posts.push('send');
        return json({ expires_at: '2026-12-22T09:44:00Z' });
      },
      'POST /api/me/email/verify/confirm': async (r) => {
        posts.push('confirm ' + JSON.stringify(await r.json()));
        return confirmAnswer();
      },
      'GET /api/directory': () => json({ users: [] }),
    });
    const user = userEvent.setup();
    const { container } = renderWithSession(<EmailLine user={BOB(NONE, true)} self markVerified={false} />);
    const box = await findEl(container, '[data-pp-email="bob"]');
    expect(box.querySelector('[data-email-state="unverified"]')).toHaveTextContent('Not verified');
    expect(container.querySelector('[data-act="email-mark-verified"]')).toBeNull();
    await waitFor(() => expect(container.querySelector('[data-act="email-verify-send"]')).not.toBeDisabled());
    await user.click(container.querySelector<HTMLElement>('[data-act="email-verify-send"]')!);
    const code = await screen.findByLabelText('Code from the email');
    expect(code.id).toBe('pd-email-code');
    expect(code).toHaveAttribute('inputmode', 'numeric');
    expect(code).toHaveAttribute('autocomplete', 'one-time-code');
    expect(code).toHaveAttribute('maxlength', '8');
    // Hub time (Europe/Rome).
    expect(screen.getByRole('status')).toHaveTextContent('We sent a code to bob@example.org. It expires at 10:44.');
    expect(container.querySelector('[data-act="email-verify-send"]')).toHaveTextContent('Send a new code');

    // Not 8 digits: refused inline, nothing sent.
    await user.type(code, '123');
    await user.click(container.querySelector<HTMLElement>('[data-act="email-verify-confirm"]')!);
    expect(screen.getByRole('alert')).toHaveTextContent('Enter the 8 digits from the email.');
    expect(posts).toEqual(['send']);

    // A wrong code: the tries left, from attempts_left.
    await user.clear(code);
    await user.type(code, '48120000');
    await user.click(container.querySelector<HTMLElement>('[data-act="email-verify-confirm"]')!);
    await screen.findByText('Wrong code: 2 tries left.');
    expect(posts[1]).toBe('confirm {"code":"48120000"}');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // The right one: the form goes.
    confirmAnswer = () => json({ verified: true });
    await user.click(container.querySelector<HTMLElement>('[data-act="email-verify-confirm"]')!);
    await waitFor(() => expect(container.querySelector('#pd-email-code')).toBeNull());
    cleanup();

    // Mark verified: a confirm with Cancel focused; Cancel posts nothing.
    const marks: string[] = [];
    mockApi({
      'GET /api/session': () => json(SESSIONS.alice),
      'POST /api/directory/users/bob/email/verified': () => {
        marks.push('mark');
        return json({});
      },
      'GET /api/directory': () => json({ users: [] }),
    });
    const r = renderWithSession(
      <ConfirmProvider>
        <EmailLine user={BOB(ALL)} self={false} markVerified />
      </ConfirmProvider>
    );
    const mark = await findEl(r.container, '[data-act="email-mark-verified"]');
    expect(r.container.querySelector('[data-act="email-verify-send"]')).toBeNull();
    await waitFor(() => expect(mark).not.toBeDisabled());
    await user.click(mark);
    const dlg = await screen.findByRole('dialog', { name: 'Mark bob’s email as verified?' });
    expect(dlg).toHaveTextContent(
      'Apps may trust bob@example.org to recognise them. Only do this if you have confirmed the address with them.'
    );
    expect(document.activeElement).toHaveTextContent('Cancel');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(marks).toEqual([]);
    await user.click(mark);
    await screen.findByRole('dialog');
    await user.click(document.querySelector<HTMLElement>('[role="dialog"] [data-act="email-mark-verified"]')!);
    await waitFor(() => expect(marks).toEqual(['mark']));
  });

  it('impersonating: Verify and Mark verified are disabled', async () => {
    mockApi({ 'GET /api/session': () => json(makeSession({ ...SESSIONS.alice, impersonation: IMPERSONATING })) });
    const { container } = renderWithSession(
      <>
        <EmailLine user={BOB(ALL, true)} self markVerified />
      </>
    );
    await waitFor(() => expect(container.querySelector('[data-act="email-verify-send"]')).toBeDisabled());
    expect(container.querySelector('[data-act="email-mark-verified"]')).toBeDisabled();
  });
});
