import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { MailProviderGetView } from '@portcullis/api';
import { FreshAuthError, READ_ONLY_REASON, cancelFreshAuth, freshAuth } from '@portcullis/ui';
import { MailSwitchDialog } from './mail-switch-dialog';
import { AXE_RULES, stubWide, type Sent } from '../../test/test-render';
import { renderPage, servePage } from '../../test/instance-render';
import { IMPERSONATING, json, makeSession } from '../../../../packages/ui/test/session-fixture';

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
    expect(screen.getByLabelText('Type its instance id')).toBe(q('#mailsw-confirm'));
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

    // A wrong id: inline, nothing starts.
    fireEvent.change(q('#mailsw-confirm')!, { target: { value: 'mailcow' } });
    fireEvent.click(q('[data-mail-switch-go]')!);
    expect(q('[data-mail-switch-status]')!.textContent).toBe("Type the new mail server's instance id.");
    expect(q('[data-mail-switch-status] [role="alert"]')).toBeTruthy();
    expect(freshAuthMock).not.toHaveBeenCalled();

    // A cancelled sign-in: inline, the typed fields kept, nothing sent.
    freshAuthMock.mockRejectedValueOnce(new FreshAuthError('cancelled', ''));
    fireEvent.change(q('#mailsw-confirm')!, { target: { value: 'maddy' } });
    fireEvent.change(q('#mailsw-empty')!, { target: { value: '3 mailboxes start empty' } });
    fireEvent.click(q('[data-mail-switch-go]')!);
    await waitFor(() =>
      expect(q('[data-mail-switch-status]')!.textContent).toBe('The sign-in was cancelled: nothing changed.')
    );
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
    fireEvent.click(q('[data-mail-switch-go]')!);
    await waitFor(() => expect(posts(sent).length).toBe(1));
    await userEvent.click(q('[data-mail-switch-cancel]')!);
    expect(onClose).toHaveBeenCalledTimes(1);
    answer();
    expect(await screen.findByText('Switching the mail server to maddy…')).toBeTruthy();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
