/**
 * Plan 9e Task 6: a new mail password (Review Focus 3): the label rule
 * opens nothing; the window from the click; the POST with the proof; the
 * password once, with the Apple profile; ['me-mail'] is read again and
 * never holds the password.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { json } from '../../../../packages/ui/test/session-fixture';
import { MyMailCard, MY_MAIL_KEY } from './my-mail-card';
import { renderSelf, selfRoutes, serveSelf } from '../../test/self-harness';
import { FRESH, mailPw, myMail } from '../../test/self-fixtures';
import { findEl } from '../../test/person-fixtures';
import { fakePopup } from '../../test/fresh-popup';
import { stubBlobURLs } from '../../test/blob-urls';
import { AXE_RULES } from '../../test/render-people';

let restoreNav = () => {};
afterEach(async () => {
  restoreNav();
  cleanup();
  await new Promise((r) => setTimeout(r, 1));
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const SECRET = 'wq3x-Lp8v-Hn2k-7mRt';

describe('<MailCreateSheet>', () => {
  it('label rule, the window from the click, then the shown-once password', async () => {
    const b = stubBlobURLs();
    restoreNav = b.restore;
    let made = false;
    let refuse = true;
    const s = serveSelf(
      'bob',
      selfRoutes({
        'GET /api/me/mail': () =>
          json(myMail(made ? { passwords: [mailPw(), mailPw({ id: 'm9', label: 'Laptop' })] } : {})),
        'POST /api/me/mail/passwords': () => {
          if (refuse) return new Response('at most 5 mail passwords: revoke one first', { status: 409 });
          made = true;
          return json({ id: 'm9', password: SECRET, mobileconfig_b64: btoa('<plist/>') }, 201);
        },
      })
    );
    const { open, answer } = fakePopup();
    const r = renderSelf(<MyMailCard readOnly={false} freshAuth={FRESH} />);
    fireEvent.click(await findEl(r.container, '[data-msi-act="mail-create"]'));
    const dlg = await screen.findByRole('dialog', { name: 'New mail password' });
    expect(dlg).toHaveTextContent('For one device or mail app');
    const label = dlg.querySelector<HTMLInputElement>('#msi-maillabel[data-msi-maillabel]')!;
    expect(label).toHaveAttribute('maxlength', '64');
    expect(dlg).toHaveTextContent('1–64 characters on one line.');
    const exp = dlg.querySelector<HTMLSelectElement>('#msi-mailexp[data-msi-mailexp]')!;
    expect(exp.value).toBe('1y');
    expect([...exp.options].map((o) => [o.value, o.text])).toEqual([
      ['none', 'never'],
      ['90d', 'after 90 days'],
      ['1y', 'after 1 year'],
    ]);
    expect(dlg).toHaveTextContent(
      'You sign in again in a small window to confirm it’s you. Then you see the password once.'
    );
    expect((await axe(dlg, AXE_RULES)).violations).toEqual([]);
    const go = dlg.querySelector<HTMLButtonElement>('[data-msi-act="mail-create-go"]')!;
    fireEvent.click(go);
    expect(within(dlg).getByRole('alert')).toHaveTextContent('A mail password label is 1–64 characters on one line.');
    fireEvent.change(label, { target: { value: 'a\u202eb' } });
    fireEvent.click(go);
    expect(within(dlg).getByRole('alert')).toHaveTextContent('A mail password label is 1–64 characters on one line.');
    expect(open).not.toHaveBeenCalled();

    // The limit's 409 stays in the sheet.
    fireEvent.change(label, { target: { value: ' Laptop ' } });
    fireEvent.change(exp, { target: { value: '90d' } });
    fireEvent.click(go);
    expect(open).toHaveBeenCalledTimes(1);
    await answer();
    expect(await within(dlg).findByText('at most 5 mail passwords: revoke one first')).toBeTruthy();
    expect(screen.getByRole('dialog', { name: 'New mail password' })).toBe(dlg);

    refuse = false;
    fireEvent.click(go);
    expect(open).toHaveBeenCalledTimes(2);
    await answer();
    await waitFor(() => expect(s.writes()).toHaveLength(2));
    const post = s.writes()[1]!;
    expect(post.path).toBe('/api/me/mail/passwords');
    expect(Object.keys(post.body as object).sort()).toEqual(['code', 'code_verifier', 'expiry', 'label', 'nonce']);
    expect(post.body).toMatchObject({ label: 'Laptop', expiry: '90d' });

    const once = await screen.findByRole('dialog', { name: 'Your new mail password' });
    expect(screen.queryByRole('dialog', { name: 'New mail password' })).toBeNull();
    expect(once.querySelector('[data-msi-mailsecret]')).toHaveTextContent(SECRET);
    expect(once).toHaveTextContent(
      'Type it into your mail app with these settings: IMAP mail.example.org:993 SSL/TLS · SMTP mail.example.org:465 SSL/TLS · username bob@example.org.'
    );
    await waitFor(() => expect(once.querySelector('a[data-msi-dl]')).toHaveAttribute('download', 'mail.mobileconfig'));
    // ['me-mail'] is read again, and never holds the password.
    await waitFor(() => expect(r.container.querySelector('[data-msi-mailpw="m9"]')).not.toBeNull());
    expect(JSON.stringify(r.client.getQueryData(MY_MAIL_KEY))).not.toContain(SECRET);
    expect(
      JSON.stringify(
        r.client
          .getQueryCache()
          .getAll()
          .map((q) => q.state.data)
      )
    ).not.toContain(SECRET);
    expect(r.client.getMutationCache().getAll()).toHaveLength(0);
    fireEvent.click(once.querySelector('[data-msi-dlg="done"]')!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.body.innerHTML).not.toContain(SECRET);
    for (const p of b.parts) expect(p.every((x) => x === 0)).toBe(true);
  });
});
