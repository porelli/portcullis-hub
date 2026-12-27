/**
 * Plan 9e Task 6: your mail passwords (TestMySignInMailSection; Review
 * Focus 4): the settings, the addresses, the passwords by state, Revoke
 * on active ones only, the limit, read-only while signed in as you.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import type { MailPasswordView } from '@portcullis/api';
import { json } from '../../../../packages/ui/test/session-fixture';
import { MyMailCard } from './my-mail-card';
import { renderSelf, selfRoutes, serveSelf } from '../../test/self-harness';
import { FRESH, mailPw, myMail } from '../../test/self-fixtures';
import { findEl } from '../../test/person-fixtures';
import { AXE_RULES } from '../../test/render-people';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function card(viewer: 'bob' | 'imp', mail: () => Response, over: Record<string, () => Response> = {}) {
  const s = serveSelf(viewer, selfRoutes({ 'GET /api/me/mail': mail, ...over }));
  const r = renderSelf(<MyMailCard readOnly={viewer === 'imp'} freshAuth={FRESH} />);
  return { s, r };
}

const acts = (el: Element) => [...el.querySelectorAll('[data-msi-act]')].map((b) => b.getAttribute('data-msi-act'));

describe('<MyMailCard>', () => {
  it('settings, addresses, passwords and their states; Create hidden at the limit', async () => {
    const hostile = '<img src=x onerror=alert(1)>';
    const { r } = card('bob', () =>
      json(
        myMail({
          passwords: [
            mailPw(),
            mailPw({ id: 'm2', label: 'Thunderbird', state: 'reset_by_restore', status: 'voided' }),
            mailPw({ id: 'm3', label: hostile, expires_at: '2027-12-01T00:00:00Z' }),
            mailPw({ id: 'm4', label: 'Old', state: 'provider_changed', status: 'voided', voided_on: '2026-12-03' }),
          ],
        })
      )
    );
    const box = await findEl(r.container, 'section[data-msi-mail] [data-msi-mail-body]');
    expect(r.container.querySelector('#msi-mail-h')).toHaveTextContent('Mail passwords');
    expect(box).toHaveTextContent(
      'Each device or mail app gets its own password. It works for mail only (never to sign in here), and you see it once.'
    );
    const dl = box.querySelector('dl')!;
    expect([...dl.querySelectorAll('dt')].map((d) => d.textContent)).toEqual([
      'Username',
      'Incoming (IMAP)',
      'Outgoing (SMTP)',
      'Addresses',
    ]);
    expect([...dl.querySelectorAll('dd')].map((d) => d.textContent)).toEqual([
      'bob@example.org',
      'mail.example.org · port 993 · SSL/TLS',
      'mail.example.org · port 465 · SSL/TLS (or 587 · STARTTLS)',
      'bob@example.org, bob@team.example.org',
    ]);
    const row = (id: string) => box.querySelector(`[data-msi-mailpw="${id}"]`)!;
    expect(row('m1')).toHaveTextContent('iPhone Mail');
    expect(row('m1')).toHaveTextContent('no expiry');
    expect(acts(row('m1'))).toEqual(['mail-revoke']);
    const rev = row('m1').querySelector('[data-msi-act="mail-revoke"]')!;
    expect(rev).toHaveAttribute('data-mail-id', 'm1');
    expect(rev).toHaveAttribute('data-mail-label', 'iPhone Mail');
    expect(acts(row('m2'))).toEqual([]);
    expect(row('m2')).toHaveTextContent('reset by a restore');
    expect(row('m4')).toHaveTextContent('the mail server changed on 3 Dec 2026: create a new mail password');
    expect(row('m3').querySelector('b')!.textContent).toBe(hostile);
    expect(row('m3')).toHaveTextContent('expires');
    expect(box.querySelector('img')).toBeNull();
    const create = box.querySelector<HTMLButtonElement>('[data-msi-act="mail-create"]')!;
    expect(create).toBeEnabled();
    expect(create).toHaveTextContent('+ New mail password…');
    expect(box.querySelector('[data-msi-panel="mail"] [data-msi-pstatus]')).not.toBeNull();
    expect((await axe(r.container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // Five active of five: + New is locked with its reason.
    const five = Array.from({ length: 5 }, (_, i) => mailPw({ id: `a${i}`, label: `App ${i}` }));
    const c2 = card('bob', () => json(myMail({ passwords: five, max_passwords: 5 })));
    const b2 = await findEl<HTMLButtonElement>(c2.r.container, '[data-msi-act="mail-create"]');
    expect(b2).toBeDisabled();
    expect(c2.r.container.querySelector('#msi-mail-full')).toHaveTextContent(
      'At most 5 mail passwords: revoke one first.'
    );
    cleanup();

    // None yet.
    const c3 = card('bob', () => json(myMail({ passwords: [] })));
    expect(await findEl(c3.r.container, '[data-msi-mail-body]')).toHaveTextContent('No mail passwords yet.');
  });

  it('unknown states fail closed; 404 hides; errors say so', async () => {
    const odd = [
      mailPw({ id: 'u1', state: 'something_new' as MailPasswordView['state'] }),
      mailPw({ id: 'u2', state: undefined as unknown as MailPasswordView['state'] }),
      mailPw({ id: 'u3', state: 'unconfirmed' }),
    ];
    // An odd limit locks + New too.
    const c1 = card('bob', () => json(myMail({ passwords: odd, max_passwords: undefined as unknown as number })));
    const box = await findEl(c1.r.container, '[data-msi-mail-body]');
    expect(box.querySelectorAll('[data-msi-act="mail-revoke"]')).toHaveLength(0);
    expect(box.querySelector('[data-msi-mailpw="u1"]')).toHaveTextContent('unknown');
    expect(box.querySelector('[data-msi-mailpw="u3"]')).toHaveTextContent('not confirmed');
    expect(box.querySelector('[data-msi-act="mail-create"]')).toBeDisabled();
    cleanup();

    const c2 = card('bob', () => new Response('no mailbox', { status: 404 }));
    await waitFor(() => expect(c2.s.reads('/api/me/mail').length).toBe(1));
    await new Promise((res) => setTimeout(res, 20));
    expect(c2.r.container.querySelector('[data-msi-mail]')).toBeNull();
    cleanup();

    const c3 = card('bob', () => new Response('the mail server didn’t answer. Try again later.', { status: 502 }));
    const sec = await findEl(c3.r.container, '[data-msi-mail]');
    await waitFor(() =>
      expect(within(sec as HTMLElement).getByRole('alert')).toHaveTextContent(
        'Mail passwords aren’t available: the mail server didn’t answer. Try again later.'
      )
    );
    expect(sec.querySelector('[data-msi-act]')).toBeNull();
  });

  it('read-only while signed in as you', async () => {
    const { r } = card('imp', () => json(myMail()));
    const box = await findEl(r.container, '[data-msi-mail-body]');
    expect(box.querySelectorAll('[data-msi-act]')).toHaveLength(0);
    expect(box).toHaveTextContent('Read-only while you are signed in as someone else.');
  });

  it('revoke asks with Cancel focused, then DELETE', async () => {
    let gone = false;
    const { s, r } = card(
      'bob',
      () =>
        json(
          myMail(gone ? { passwords: [mailPw({ id: 'm2', label: 'Thunderbird', state: 'reset_by_restore' })] } : {})
        ),
      {
        'DELETE /api/me/mail/passwords/m1': () => {
          gone = true;
          return new Response(null, { status: 204 });
        },
      }
    );
    fireEvent.click(await findEl(r.container, '[data-msi-mailpw="m1"] [data-msi-act="mail-revoke"]'));
    let ask = await screen.findByRole('dialog', { name: 'Revoke the mail password “iPhone Mail”?' });
    expect(ask).toHaveTextContent('Mail apps using it stop at once.');
    const cancel = within(ask).getByRole('button', { name: 'Cancel' });
    await waitFor(() => expect(cancel).toHaveFocus());
    fireEvent.click(cancel);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(s.writes()).toEqual([]);

    fireEvent.click(r.container.querySelector('[data-msi-mailpw="m1"] [data-msi-act="mail-revoke"]')!);
    ask = await screen.findByRole('dialog');
    fireEvent.click(within(ask).getByRole('button', { name: 'Revoke' }));
    await waitFor(() => expect(s.writes()).toHaveLength(1));
    expect(s.writes()[0]).toMatchObject({ method: 'DELETE', path: '/api/me/mail/passwords/m1' });
    await waitFor(() =>
      expect(r.container.querySelector('[data-msi-panel="mail"]')).toHaveTextContent('Revoked “iPhone Mail”.')
    );
    await waitFor(() => expect(r.container.querySelector('[data-msi-mailpw="m1"]')).toBeNull());
  });
});
