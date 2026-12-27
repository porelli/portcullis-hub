/**
 * Plan 9b Task 8: a person's Mail (the old personMailHtml): addresses,
 * the aliases for administrators, the passwords by state, Revoke asks;
 * only the person creates a mail password; a 403/404 hides the card.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { ConfirmProvider, Toaster } from '@portcullis/ui';
import type { HelpCan, PersonMailView } from '@portcullis/api';
import { json, mockApi, renderWithSession, type Route } from '../../../../packages/ui/test/session-fixture';
import { MailCard } from './mail-card';
import { ALL_HELP, NO_HELP, signinView } from '../../test/signin-fixtures';
import { SESSIONS, findEl } from '../../test/person-fixtures';

const AXE_RULES = { rules: { 'color-contrast': { enabled: false } } };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-22T12:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// The mockup's three rows: active, unconfirmed, reset by a restore.
const MAIL = (): PersonMailView => ({
  addresses: ['bob@example.org'],
  aliases: ['b.rossi@example.org'],
  passwords: [
    {
      id: 'p1',
      label: 'Phone',
      created_at: '2026-11-02T10:00:00Z',
      expires_at: null,
      last_used: null,
      status: 'active',
      state: 'active',
    },
    {
      id: 'p2',
      label: '<b>Laptop</b>',
      created_at: '2026-11-03T10:00:00Z',
      expires_at: '2027-03-01T00:00:00Z',
      last_used: null,
      status: 'unconfirmed',
      state: 'unconfirmed',
    },
    {
      id: 'p3',
      label: 'Old',
      created_at: '2026-01-02T10:00:00Z',
      expires_at: null,
      last_used: null,
      status: 'voided',
      state: 'reset_by_restore',
    },
  ],
});

function card(can: HelpCan, routes: Record<string, Route> = {}, session = SESSIONS.alice) {
  mockApi({
    'GET /api/session': () => json(session),
    'GET /api/directory/users/bob/signin': () => json(signinView({ can })),
    'GET /api/directory/users/bob/mail': () => json(MAIL()),
    ...routes,
  });
  return renderWithSession(
    <ConfirmProvider>
      <MailCard user="bob" />
      <Toaster />
    </ConfirmProvider>
  );
}

describe('<MailCard>', () => {
  it('addresses, aliases for admins, rows by state, Revoke asks; only the person creates', async () => {
    const puts: unknown[] = [];
    const dels: string[] = [];
    let refuse = true;
    const r = card(ALL_HELP, {
      'PUT /api/directory/users/bob/mail': async (req) => {
        puts.push(await req.json());
        if (refuse) return new Response('x@elsewhere.org is not on a mail domain', { status: 400 });
        return json({});
      },
      'DELETE /api/directory/users/bob/mail/passwords/p1': () => {
        dels.push('p1');
        return json({});
      },
    });
    const sec = await findEl(r.container, '[data-pp-mail="bob"]');
    expect(sec).toHaveAttribute('aria-labelledby', 'pd-pp-mail-h');
    const body = await findEl(sec, '[data-pp-mail-body] [data-pp-aliases]').then(() =>
      sec.querySelector('[data-pp-mail-body]')!
    );
    expect(body).toHaveTextContent('bob@example.org');
    const ta = sec.querySelector<HTMLTextAreaElement>('#pd-pp-aliases')!;
    expect(ta).toHaveAttribute('data-pp-aliases');
    expect(ta.value).toBe('b.rossi@example.org');
    expect(sec).toHaveTextContent('One address per line, on a mail domain.');

    // The three rows: Revoke on the active two only; labels are text.
    const rows = [...sec.querySelectorAll('li')];
    expect(rows.map((l) => l.querySelector('[data-act="mail-pw-revoke"]')?.getAttribute('data-id') ?? null)).toEqual([
      'p1',
      'p2',
      null,
    ]);
    expect(rows[1]).toHaveTextContent(
      '<b>Laptop</b>created 3 Nov · expires 1 Mar 2027not confirmed: the mail server can’t be read'
    );
    expect(rows[1]!.querySelector('[data-act="mail-pw-revoke"]')).toHaveAttribute('data-label', '<b>Laptop</b>');
    expect(rows[2]).toHaveTextContent('reset by a restore');
    expect(sec.querySelector('b')).toBeNull();
    expect(sec).toHaveTextContent('Only bob can create a mail password, on their Sign-in page.');
    expect(sec.textContent).not.toMatch(/Create|New mail password/);
    expect((await axe(r.container, AXE_RULES)).violations).toEqual([]);

    // Save aliases: a refusal inline under the field; then saved.
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.clear(ta);
    await user.type(ta, ' bob.r@example.org {Enter}{Enter}x@elsewhere.org');
    const save = sec.querySelector<HTMLElement>('[data-act="mail-aliases-save"]')!;
    await waitFor(() => expect(save).not.toBeDisabled());
    await user.click(save);
    expect(await findEl(sec, '#pd-pp-aliases-err')).toHaveTextContent('x@elsewhere.org is not on a mail domain');
    expect(ta).toHaveAttribute('aria-invalid', 'true');
    expect(puts[0]).toEqual({ aliases: ['bob.r@example.org', 'x@elsewhere.org'] });
    refuse = false;
    await user.click(save);
    await waitFor(() => expect(puts).toHaveLength(2));
    await waitFor(() => expect(sec.querySelector('#pd-pp-aliases-err')).toBeNull());

    // Revoke asks; Cancel sends nothing.
    const rv = sec.querySelector<HTMLElement>('[data-act="mail-pw-revoke"][data-id="p1"]')!;
    await user.click(rv);
    const dlg = await screen.findByRole('dialog', { name: 'Revoke bob’s mail password “Phone”?' });
    expect(dlg).toHaveTextContent('Mail apps using it stop at once.');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(dels).toEqual([]);
    await user.click(rv);
    await screen.findByRole('dialog');
    await user.click(screen.getByRole('button', { name: 'Revoke' }));
    await waitFor(() => expect(dels).toEqual(['p1']));
  });

  it('a delegate: no aliases, no Revoke without can; a 404 or 403 hides the card', async () => {
    let r = card({ ...NO_HELP, setup_link: true }, {}, SESSIONS.dana);
    const sec = await findEl(r.container, '[data-pp-mail="bob"] li');
    expect(r.container.querySelector('[data-pp-aliases]')).toBeNull();
    expect(r.container.querySelector('[data-act="mail-pw-revoke"]')).toBeNull();
    expect(sec).toBeTruthy();
    cleanup();

    // A holder (mail_revoke): Revoke, still no aliases.
    r = card({ ...NO_HELP, mail_revoke: true }, {}, SESSIONS.dana);
    await findEl(r.container, '[data-act="mail-pw-revoke"]');
    expect(r.container.querySelector('[data-pp-aliases]')).toBeNull();
    cleanup();

    // No mailbox.
    r = card(ALL_HELP, {
      'GET /api/directory/users/bob/mail': () => json({ addresses: [], aliases: [], passwords: [] }),
    });
    const mb = await findEl(r.container, '[data-pp-mail-body]');
    await waitFor(() => expect(mb).toHaveTextContent('No mailbox: bob isn’t in mail_users.'));
    await waitFor(() => expect(r.container).toHaveTextContent('None.'));
    expect(r.container.querySelector('[data-pp-aliases]')).toBeNull();
    cleanup();

    for (const status of [404, 403]) {
      let read = false;
      r = card(ALL_HELP, {
        'GET /api/directory/users/bob/mail': () => {
          read = true;
          return new Response('no', { status });
        },
      });
      await waitFor(() => expect(read).toBe(true));
      await waitFor(() => expect(r.container.querySelector('[data-pp-mail]')).toBeNull());
      expect(r.container.textContent).toBe('');
      cleanup();
    }
  });
});
