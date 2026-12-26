import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, cleanup, waitFor, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { MailProviderGetView } from '@portcullis/api';
import { FreshAuthError, READ_ONLY_REASON, cancelFreshAuth, freshAuth } from '@portcullis/ui';
import { MailSwitchDialog } from './mail-switch-dialog';
import { AXE_RULES, stubWide, type Sent } from '../../test/test-render';
import { renderPage, servePage } from '../../test/instance-render';
import { IMPERSONATING, json, makeSession } from '../../../../packages/ui/test/session-fixture';
import { countsInvalidated, seedCounts } from '../../test/signin-cards';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/apps/instance',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

vi.mock('@portcullis/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@portcullis/ui')>()),
  freshAuth: vi.fn(),
  cancelFreshAuth: vi.fn(),
}));

const freshAuthMock = vi.mocked(freshAuth);
const cancelMock = vi.mocked(cancelFreshAuth);
const PROOF = { code: 'the-code', code_verifier: 'the-verifier', nonce: 'the-nonce' };
const fa = (client: string) => ({
  authorize_url: 'https://sso.example.test/realms/portcullis/protocol/openid-connect/auth',
  client_id: client,
  redirect_uri: 'https://hub.example.test/',
});

function target(phrase: string, client: string, warning: string): MailProviderGetView {
  return {
    wired: false,
    mode: '',
    provider: null,
    void: null,
    held: null,
    refused_because: [],
    warning,
    admin_view: false,
    label: 'Mailcow',
    switch_phrase: phrase,
    fresh_auth: fa(client),
  };
}

const PHRASE14 = '14 mailboxes start empty';
const MAILCOW_WARNING =
  'mailcow keeps no mail from Stalwart: every mailbox starts empty there, and every mail password is voided. People set new ones on their Sign-in page.';
const NOT_READY = "mailcow isn't ready: its checks smtp and imap are failing. Start it and try again.";
const WAITING = 'Sign in again in the sign-in window…';
const BLOCKED = 'Allow pop-ups for this page: the fresh sign-in opens in a small window.';

const q = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const posts = (sent: Sent[]) => sent.filter((s) => s.method === 'POST');

beforeEach(() => {
  stubWide(true);
  freshAuthMock.mockReset();
  cancelMock.mockReset();
  freshAuthMock.mockResolvedValue({ kind: 'proof', proof: PROOF });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('<MailSwitchDialog>', () => {
  it('switch: no candidates; phrase loads per target; freshAuth then POST', async () => {
    // No other candidate: the sentence and Close only.
    servePage();
    const closed = vi.fn();
    const first = renderPage(<MailSwitchDialog from="stalwart" candidates={['stalwart']} onClose={closed} />);
    const none = await screen.findByRole('dialog');
    expect(none).toHaveAttribute('data-mail-switch');
    expect(none).toHaveTextContent(
      'There is no other mail server to switch to. Add one from the Marketplace first (it stays unwired until you switch), then come back here.'
    );
    expect(q('[data-mail-switch-cancel]')).toHaveTextContent('Close');
    expect(q('[data-mail-switch-go]')).toBeNull();
    expect(q('#mailsw-to')).toBeNull();
    expect((await axe(first.container.ownerDocument.body, AXE_RULES)).violations).toEqual([]);
    await userEvent.click(q('[data-mail-switch-cancel]')!);
    expect(closed).toHaveBeenCalledTimes(1);
    first.unmount();
    cleanup();

    // Two targets: each one's own view gives its phrase, warning and fresh sign-in.
    const sent = servePage({
      routes: {
        'GET /api/instances/mailcow/mail-provider': () =>
          json(target('12 mailboxes start empty', 'fa-mailcow', 'Mailcow keeps mail in its volumes.')),
        'GET /api/instances/maddy/mail-provider': () =>
          json(target('3 mailboxes start empty', 'fa-maddy', 'Maddy keeps mail in its volumes.')),
        'POST /api/mail/provider/switch': () =>
          json({ op_id: 'op-sw', op: 'mail.switch', instance: 'maddy', poll: '/api/instances/maddy/op?op_id=op-sw', warning: '' }, 202),
      },
    });
    const onClose = vi.fn();
    renderPage(<MailSwitchDialog from="stalwart" candidates={['stalwart', 'mailcow', 'maddy']} onClose={onClose} />);
    const dlg = await screen.findByRole('dialog');
    expect(dlg).toHaveAttribute('data-mail-switch');
    const sel = q<HTMLSelectElement>('#mailsw-to')!;
    expect(sel).toHaveAttribute('data-mail-switch-to');
    expect(screen.getByLabelText('New mail server')).toBe(sel);
    expect([...sel.options].map((o) => o.value)).toEqual(['mailcow', 'maddy']);
    await waitFor(() => expect(q('[data-mail-switch-phrase]')!.textContent).toBe('12 mailboxes start empty'));
    expect(q('[data-mail-warning]')).toHaveTextContent('Mailcow keeps mail in its volumes.');
    // Cancel has the initial focus; Switch is red.
    expect(q('[data-mail-switch-cancel]')).toHaveFocus();
    expect(q('[data-mail-switch-cancel]')).toHaveTextContent('Cancel');
    expect(q('[data-mail-switch-go]')!.className).toContain('bg-danger');
    expect(screen.getByLabelText('Type its instance id, mailcow')).toBe(q('#mailsw-confirm'));
    expect(q('#mailsw-confirm')).toHaveAttribute('data-mail-switch-confirm');
    expect(screen.getByLabelText('Type 12 mailboxes start empty')).toBe(q('#mailsw-empty'));
    expect(q('#mailsw-empty')).toHaveAttribute('data-mail-switch-empty');
    expect(q('[data-mail-switch-status]')).toBeTruthy();
    expect((await axe(document.body, AXE_RULES)).violations).toEqual([]);

    // Another target: its own view is read.
    await userEvent.selectOptions(sel, 'maddy');
    await waitFor(() => expect(q('[data-mail-switch-phrase]')!.textContent).toBe('3 mailboxes start empty'));
    expect(q('[data-mail-warning]')).toHaveTextContent('Maddy keeps mail in its volumes.');
    expect(sent.some((s) => s.path === '/api/instances/maddy/mail-provider')).toBe(true);

    // A wrong id (7d: Switch stays off until both fields match): nothing starts.
    fireEvent.change(q('#mailsw-confirm')!, { target: { value: 'mailcow' } });
    fireEvent.change(q('#mailsw-empty')!, { target: { value: '3 mailboxes start empty' } });
    expect(q('[data-mail-switch-go]')).toBeDisabled();
    fireEvent.click(q('[data-mail-switch-go]')!);
    expect(freshAuthMock).not.toHaveBeenCalled();

    // A cancelled sign-in (7d: shows nothing): the typed fields kept, nothing sent.
    freshAuthMock.mockRejectedValueOnce(new FreshAuthError('cancelled', ''));
    fireEvent.change(q('#mailsw-confirm')!, { target: { value: 'maddy' } });
    fireEvent.click(q('[data-mail-switch-go]')!);
    await waitFor(() => expect(q('[data-mail-switch-go]')).toBeEnabled());
    expect(q('[data-mail-switch-status] [role="alert"]')).toBeNull();
    expect(q<HTMLInputElement>('#mailsw-confirm')!.value).toBe('maddy');
    expect(posts(sent)).toEqual([]);

    // Switch: the fresh sign-in (the target's client) starts in the click, then the POST.
    fireEvent.click(q('[data-mail-switch-go]')!);
    expect(freshAuthMock).toHaveBeenCalledTimes(2);
    expect(freshAuthMock.mock.calls[1]?.[0]).toEqual(fa('fa-maddy'));
    expect(posts(sent)).toEqual([]);
    await waitFor(() => expect(posts(sent).length).toBe(1));
    expect(posts(sent)[0]).toEqual({
      method: 'POST',
      path: '/api/mail/provider/switch',
      query: '',
      body: { to: 'maddy', confirm: 'maddy', confirm_empty: '3 mailboxes start empty', ...PROOF },
    });
    expect(await screen.findByText('Switching the mail server to maddy…')).toBeTruthy();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("a late answer for the first target doesn't overwrite the second's phrase", async () => {
    let release: () => void = () => {};
    const late = new Promise<void>((r) => {
      release = r;
    });
    servePage({
      routes: {
        'GET /api/instances/mailcow/mail-provider': async () => {
          await late;
          return json(target('12 mailboxes start empty', 'fa-mailcow', 'Mailcow warning.'));
        },
        'GET /api/instances/maddy/mail-provider': () => json(target('3 mailboxes start empty', 'fa-maddy', 'Maddy warning.')),
      },
    });
    renderPage(<MailSwitchDialog from="stalwart" candidates={['mailcow', 'maddy']} onClose={() => {}} />);
    await screen.findByRole('dialog');
    // mailcow's answer is still pending: switch to maddy, whose answer lands.
    await userEvent.selectOptions(q<HTMLSelectElement>('#mailsw-to')!, 'maddy');
    await waitFor(() => expect(q('[data-mail-switch-phrase]')!.textContent).toBe('3 mailboxes start empty'));
    // Now mailcow's late answer lands: maddy's phrase, warning and client stay.
    release();
    await new Promise((r) => setTimeout(r, 30));
    expect(q('[data-mail-switch-phrase]')!.textContent).toBe('3 mailboxes start empty');
    expect(q('[data-mail-warning]')).toHaveTextContent('Maddy warning.');
    fireEvent.change(q('#mailsw-confirm')!, { target: { value: 'maddy' } });
    fireEvent.change(q('#mailsw-empty')!, { target: { value: '3 mailboxes start empty' } });
    fireEvent.click(q('[data-mail-switch-go]')!);
    expect(freshAuthMock.mock.calls[0]?.[0]).toEqual(fa('fa-maddy'));
  });

  it('impersonating: Switch disabled with READ_ONLY_REASON', async () => {
    servePage({
      session: makeSession({ impersonation: IMPERSONATING }),
      routes: {
        'GET /api/instances/maddy/mail-provider': () => json(target('3 mailboxes start empty', 'fa-maddy', '')),
      },
    });
    renderPage(<MailSwitchDialog from="stalwart" candidates={['maddy']} onClose={() => {}} />);
    await screen.findByRole('dialog');
    const go = await waitFor(() => {
      const b = q<HTMLButtonElement>('[data-mail-switch-go]');
      if (!b) throw new Error('no Switch');
      return b;
    });
    await waitFor(() => expect(go).toBeDisabled());
    expect(go.closest('[data-write-blocked]')).toHaveTextContent(READ_ONLY_REASON);
  });

  it('unmounting during the sign-in cancels it', async () => {
    servePage({
      routes: {
        'GET /api/instances/maddy/mail-provider': () => json(target('3 mailboxes start empty', 'fa-maddy', '')),
      },
    });
    freshAuthMock.mockReturnValue(new Promise(() => {}));
    const { unmount } = renderPage(<MailSwitchDialog from="stalwart" candidates={['maddy']} onClose={() => {}} />);
    await waitFor(() => expect(q('[data-mail-switch-phrase]')!.textContent).toBe('3 mailboxes start empty'));
    fireEvent.change(q('#mailsw-confirm')!, { target: { value: 'maddy' } });
    fireEvent.change(q('#mailsw-empty')!, { target: { value: '3 mailboxes start empty' } });
    fireEvent.click(q('[data-mail-switch-go]')!);
    expect(freshAuthMock).toHaveBeenCalledTimes(1);
    expect(cancelMock).not.toHaveBeenCalled();
    unmount();
    expect(cancelMock).toHaveBeenCalledTimes(1);
  });

  it('a close while the switch is in flight calls onClose once', async () => {
    let answer: () => void = () => {};
    const pending = new Promise<void>((r) => {
      answer = r;
    });
    const sent = servePage({
      routes: {
        'GET /api/instances/maddy/mail-provider': () => json(target('3 mailboxes start empty', 'fa-maddy', '')),
        'POST /api/mail/provider/switch': async () => {
          await pending;
          return json({ op_id: 'op-sw', op: 'mail.switch', instance: 'maddy', poll: '', warning: '' }, 202);
        },
      },
    });
    const onClose = vi.fn();
    renderPage(<MailSwitchDialog from="stalwart" candidates={['maddy']} onClose={onClose} />);
    await waitFor(() => expect(q('[data-mail-switch-phrase]')!.textContent).toBe('3 mailboxes start empty'));
    fireEvent.change(q('#mailsw-confirm')!, { target: { value: 'maddy' } });
    fireEvent.change(q('#mailsw-empty')!, { target: { value: '3 mailboxes start empty' } });
    fireEvent.click(q('[data-mail-switch-go]')!);
    await waitFor(() => expect(posts(sent).length).toBe(1));
    await userEvent.click(q('[data-mail-switch-cancel]')!);
    expect(onClose).toHaveBeenCalledTimes(1);
    answer();
    expect(await screen.findByText('Switching the mail server to maddy…')).toBeTruthy();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // Plan 7d Task 4: the approved drawing (mail.py switch_body / dialog_frames).

  it("drawn labels, subtitle and the target's warning", async () => {
    servePage({
      routes: {
        'GET /api/instances/mailcow/mail-provider': () => json(target(PHRASE14, 'fa-mailcow', MAILCOW_WARNING)),
      },
    });
    const { container } = renderPage(
      <MailSwitchDialog from="stalwart" fromLabel="Stalwart" candidates={['stalwart', 'mailcow']} onClose={() => {}} />
    );
    const dlg = await screen.findByRole('dialog', { name: 'Switch the mail server' });
    expect(dlg).toHaveAccessibleDescription('from Stalwart (stalwart)');
    await waitFor(() => expect(q('[data-mail-switch-phrase]')!.textContent).toBe(PHRASE14));
    // The target's warning, an amber note at the top of the body.
    const warn = q('[data-mail-warning]')!;
    expect(warn.textContent).toBe(MAILCOW_WARNING);
    expect(warn.closest('[data-mail-switch-warning]')!.className).toContain('border-warn');
    // The drawn labels; 3f's hooks stay.
    expect(screen.getByLabelText('New mail server')).toHaveAccessibleDescription("Installed mail servers that aren't wired.");
    expect(screen.getByLabelText('Type its instance id, mailcow')).toBe(q('#mailsw-confirm'));
    expect(q('label[for="mailsw-confirm"] code')!.textContent).toBe('mailcow');
    expect(screen.getByLabelText('Type ' + PHRASE14)).toBe(q('#mailsw-empty'));
    // The line under the fields.
    expect(q('[data-mail-switch-fresh]')!.textContent).toBe(
      'A fresh sign-in follows the Switch click. Stalwart stays wired, read-only, until mailcow answers; then Stalwart is unwired.'
    );
    // Switch: red, the lock before its label.
    const go = q<HTMLButtonElement>('[data-mail-switch-go]')!;
    expect(go.className).toContain('bg-danger');
    expect(go.textContent).toBe('Switch');
    expect(go.firstElementChild?.tagName.toLowerCase()).toBe('svg');
    expect(go.firstElementChild).toHaveClass('lucide-lock');
    expect((await axe(container.ownerDocument.body, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // 3f's callers (no fromLabel): the sub line names the id only.
    servePage({
      routes: {
        'GET /api/instances/mailcow/mail-provider': () => json(target(PHRASE14, 'fa-mailcow', '')),
      },
    });
    renderPage(<MailSwitchDialog from="stalwart" candidates={['mailcow']} onClose={() => {}} />);
    const plain = await screen.findByRole('dialog', { name: 'Switch the mail server' });
    expect(plain).toHaveAccessibleDescription('from stalwart');
    await waitFor(() => expect(q('[data-mail-switch-phrase]')!.textContent).toBe(PHRASE14));
    expect(q('[data-mail-warning]')).toBeNull();
    expect(q('[data-mail-switch-fresh]')!.textContent).toBe(
      'A fresh sign-in follows the Switch click. stalwart stays wired, read-only, until mailcow answers; then stalwart is unwired.'
    );
  });

  it('Switch stays off until both fields match and the view has loaded', async () => {
    let release: () => void = () => {};
    const late = new Promise<void>((r) => {
      release = r;
    });
    servePage({
      routes: {
        'GET /api/instances/mailcow/mail-provider': async () => {
          await late;
          return json(target(PHRASE14, 'fa-mailcow', ''));
        },
        'GET /api/instances/maddy/mail-provider': () => json(target('', 'fa-maddy', '')),
      },
    });
    renderPage(<MailSwitchDialog from="stalwart" candidates={['mailcow', 'maddy']} onClose={() => {}} />);
    await screen.findByRole('dialog');
    const go = q<HTMLButtonElement>('[data-mail-switch-go]')!;
    const type = (id: string, phrase: string) => {
      fireEvent.change(q('#mailsw-confirm')!, { target: { value: id } });
      fireEvent.change(q('#mailsw-empty')!, { target: { value: phrase } });
    };
    expect(go).toBeDisabled();
    // Both typed right, but the view hasn't loaded: still off.
    type('mailcow', PHRASE14);
    expect(go).toBeDisabled();
    fireEvent.click(go);
    expect(freshAuthMock).not.toHaveBeenCalled();
    release();
    await waitFor(() => expect(q('[data-mail-switch-phrase]')!.textContent).toBe(PHRASE14));
    await waitFor(() => expect(go).toBeEnabled());
    // Trimmed, but otherwise exact.
    type('  mailcow ', ' ' + PHRASE14 + '  ');
    expect(go).toBeEnabled();
    for (const [id, phrase] of [
      ['Mailcow', PHRASE14],
      ['mailco', PHRASE14],
      ['', PHRASE14],
      ['mailcow', '14 mailboxes start Empty'],
      ['mailcow', '14 mailboxes'],
      ['mailcow', ''],
    ] as const) {
      type(id, phrase);
      expect(go).toBeDisabled();
    }
    fireEvent.click(go);
    expect(freshAuthMock).not.toHaveBeenCalled();
    // A view without a phrase never enables Switch (fail closed), not even with the placeholder typed.
    await userEvent.selectOptions(q<HTMLSelectElement>('#mailsw-to')!, 'maddy');
    await waitFor(() => expect(q('[data-mail-switch-phrase]')!.textContent).toBe('<n> mailboxes start empty'));
    type('maddy', '<n> mailboxes start empty');
    expect(go).toBeDisabled();
    type('maddy', '');
    expect(go).toBeDisabled();
  });

  it('changing the target clears the typed fields', async () => {
    let mailcowReads = 0;
    let releaseMaddy: () => void = () => {};
    const maddyLate = new Promise<void>((r) => {
      releaseMaddy = r;
    });
    let releaseMailcow: () => void = () => {};
    const mailcowLate = new Promise<void>((r) => {
      releaseMailcow = r;
    });
    const sent = servePage({
      routes: {
        'GET /api/instances/mailcow/mail-provider': async () => {
          if (mailcowReads++ > 0) await mailcowLate;
          return json(target(PHRASE14, 'fa-mailcow', 'Mailcow warning.'));
        },
        'GET /api/instances/maddy/mail-provider': async () => {
          await maddyLate;
          return json(target('3 mailboxes start empty', 'fa-maddy', 'Maddy warning.'));
        },
        'POST /api/mail/provider/switch': () =>
          json({ op_id: 'op-sw', op: 'mail.switch', instance: 'maddy', poll: '', warning: '' }, 202),
      },
    });
    renderPage(<MailSwitchDialog from="stalwart" candidates={['mailcow', 'maddy']} onClose={() => {}} />);
    await waitFor(() => expect(q('[data-mail-switch-phrase]')!.textContent).toBe(PHRASE14));
    const go = q<HTMLButtonElement>('[data-mail-switch-go]')!;
    fireEvent.change(q('#mailsw-confirm')!, { target: { value: 'mailcow' } });
    fireEvent.change(q('#mailsw-empty')!, { target: { value: PHRASE14 } });
    expect(go).toBeEnabled();

    // Another target: both fields and the first target's view are gone.
    await userEvent.selectOptions(q<HTMLSelectElement>('#mailsw-to')!, 'maddy');
    expect(q<HTMLInputElement>('#mailsw-confirm')!.value).toBe('');
    expect(q<HTMLInputElement>('#mailsw-empty')!.value).toBe('');
    expect(q('[data-mail-switch-phrase]')!.textContent).toBe('…');
    expect(q('[data-mail-warning]')).toBeNull();
    expect(go).toBeDisabled();
    // The first target's phrase, or the new id before its view loads, never confirm the second.
    fireEvent.change(q('#mailsw-confirm')!, { target: { value: 'maddy' } });
    fireEvent.change(q('#mailsw-empty')!, { target: { value: PHRASE14 } });
    expect(go).toBeDisabled();
    fireEvent.change(q('#mailsw-empty')!, { target: { value: '3 mailboxes start empty' } });
    expect(go).toBeDisabled();
    fireEvent.click(go);
    expect(freshAuthMock).not.toHaveBeenCalled();
    releaseMaddy();
    await waitFor(() => expect(q('[data-mail-switch-phrase]')!.textContent).toBe('3 mailboxes start empty'));
    await waitFor(() => expect(go).toBeEnabled());

    // Back to the first: its old view isn't reused; Switch waits for a new read.
    await userEvent.selectOptions(q<HTMLSelectElement>('#mailsw-to')!, 'mailcow');
    expect(q<HTMLInputElement>('#mailsw-confirm')!.value).toBe('');
    expect(q('[data-mail-switch-phrase]')!.textContent).toBe('…');
    fireEvent.change(q('#mailsw-confirm')!, { target: { value: 'mailcow' } });
    fireEvent.change(q('#mailsw-empty')!, { target: { value: PHRASE14 } });
    expect(go).toBeDisabled();
    releaseMailcow();
    await waitFor(() => expect(go).toBeEnabled());

    // And to the second again: only its own phrase and fresh sign-in client go out.
    await userEvent.selectOptions(q<HTMLSelectElement>('#mailsw-to')!, 'maddy');
    await waitFor(() => expect(q('[data-mail-switch-phrase]')!.textContent).toBe('3 mailboxes start empty'));
    fireEvent.change(q('#mailsw-confirm')!, { target: { value: 'maddy' } });
    fireEvent.change(q('#mailsw-empty')!, { target: { value: '3 mailboxes start empty' } });
    await waitFor(() => expect(go).toBeEnabled());
    fireEvent.click(go);
    expect(freshAuthMock).toHaveBeenCalledTimes(1);
    expect(freshAuthMock.mock.calls[0]?.[0]).toEqual(fa('fa-maddy'));
    await waitFor(() => expect(posts(sent).length).toBe(1));
    expect(posts(sent)[0]!.body).toEqual({
      to: 'maddy',
      confirm: 'maddy',
      confirm_empty: '3 mailboxes start empty',
      ...PROOF,
    });
  });

  it('a cancelled sign-in keeps the typed fields and shows nothing; a refusal shows in data-mail-switch-status', async () => {
    let refuse = true;
    const sent = servePage({
      routes: {
        'GET /api/nav-counts': () => json({}),
        'GET /api/instances/mailcow/mail-provider': () => json(target(PHRASE14, 'fa-mailcow', MAILCOW_WARNING)),
        'POST /api/mail/provider/switch': () =>
          refuse
            ? json({ error: NOT_READY }, 409)
            : json({ op_id: 'op-sw', op: 'mail.switch', instance: 'mailcow', poll: '', warning: '' }, 202),
      },
    });
    const onClose = vi.fn();
    const { client } = renderPage(
      <MailSwitchDialog from="stalwart" fromLabel="Stalwart" candidates={['mailcow']} onClose={onClose} />
    );
    await waitFor(() => expect(q('[data-mail-switch-phrase]')!.textContent).toBe(PHRASE14));
    const go = q<HTMLButtonElement>('[data-mail-switch-go]')!;
    const status = q('[data-mail-switch-status]')!;
    const kept = () => {
      expect(q<HTMLInputElement>('#mailsw-confirm')!.value).toBe('mailcow');
      expect(q<HTMLInputElement>('#mailsw-empty')!.value).toBe(PHRASE14);
    };
    fireEvent.change(q('#mailsw-confirm')!, { target: { value: 'mailcow' } });
    fireEvent.change(q('#mailsw-empty')!, { target: { value: PHRASE14 } });
    seedCounts(client);

    // The sign-in window open: Plan 1's waiting text replaces the line; Switch is busy.
    let reject: (e: unknown) => void = () => {};
    freshAuthMock.mockImplementationOnce((_fa, opts) => {
      opts?.onStatus?.(WAITING);
      return new Promise((_r, j) => {
        reject = j;
      });
    });
    fireEvent.click(go);
    expect(freshAuthMock).toHaveBeenCalledTimes(1);
    expect(q('[data-mail-switch-fresh]')!.textContent).toBe(WAITING);
    expect(go).toBeDisabled();
    expect(go).toHaveAttribute('aria-busy', 'true');
    // Cancelled: nothing sent, nothing shown, the fields kept.
    reject(new FreshAuthError('cancelled', ''));
    await waitFor(() => expect(go).toBeEnabled());
    expect(status.textContent).toBe('');
    expect(q('[data-mail-switch-fresh]')!.textContent).toContain('A fresh sign-in follows the Switch click.');
    kept();
    expect(posts(sent)).toEqual([]);

    // A blocked pop-up: Plan 1's text, inline.
    freshAuthMock.mockRejectedValueOnce(new FreshAuthError('blocked', BLOCKED));
    fireEvent.click(go);
    await waitFor(() => expect(status.textContent).toBe(BLOCKED));
    expect(status.querySelector('[role="alert"]')).toBeTruthy();
    kept();
    expect(posts(sent)).toEqual([]);
    // Nothing was sent: no refetch.
    expect(countsInvalidated(client)).toBe(false);

    // The Hub refuses: its text in data-mail-switch-status (role=alert); the fields kept, the dialog open.
    fireEvent.click(go);
    await waitFor(() => expect(posts(sent).length).toBe(1));
    await waitFor(() => expect(status.textContent).toBe(NOT_READY));
    expect(within(status).getByRole('alert')).toHaveTextContent(NOT_READY);
    kept();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByText('Switching the mail server to mailcow…')).toBeNull();
    // The POST went out: the refusal still ends with invalidateMail (the Settings counts too).
    await waitFor(() => expect(countsInvalidated(client)).toBe(true));

    // Accepted: the toast, invalidateMail (the Settings counts too), closed.
    refuse = false;
    seedCounts(client);
    fireEvent.click(go);
    expect(await screen.findByText('Switching the mail server to mailcow…')).toBeTruthy();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(countsInvalidated(client)).toBe(true));
    expect(freshAuthMock.mock.calls.every((c) => c[0]?.client_id === 'fa-mailcow')).toBe(true);
  });

  it('no candidate: Open the Marketplace and Close', async () => {
    servePage();
    const closed = vi.fn();
    const { container } = renderPage(
      <MailSwitchDialog from="stalwart" fromLabel="Stalwart" candidates={['stalwart']} onClose={closed} />
    );
    const dlg = await screen.findByRole('dialog', { name: 'Switch the mail server' });
    expect(dlg).toHaveTextContent(
      'There is no other mail server to switch to. Add one from the Marketplace first (it stays unwired until you switch), then come back here.'
    );
    const mkt = within(dlg).getByRole('link', { name: 'Open the Marketplace' });
    expect(mkt.getAttribute('href')).toBe('/apps/?view=marketplace&filter=mail');
    // Beside the Marketplace link in the footer (the dialog's own ✕ is also named Close).
    const close = q<HTMLButtonElement>('[data-mail-switch-cancel]')!;
    expect(close.textContent).toBe('Close');
    expect(close.parentElement).toBe(mkt.parentElement);
    expect(close).toHaveFocus();
    expect(q('[data-mail-switch-go]')).toBeNull();
    expect(q('#mailsw-confirm')).toBeNull();
    expect((await axe(container.ownerDocument.body, AXE_RULES)).violations).toEqual([]);
    await userEvent.click(close);
    expect(closed).toHaveBeenCalledTimes(1);
  });
});
