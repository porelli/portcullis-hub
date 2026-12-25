/**
 * Plan 7d Task 6: Settings → Mail's sensitive card (the relay with its
 * write-only password, the DKIM rotation, the former retention; the old
 * sensitiveHtml / readSensitive / sensitive-save, TestWebMailSensitiveAndFormer):
 * the fields and hooks, the fresh sign-in started inside the Save click
 * (Review Focus 1), and the password never kept or shown (Review Focus 2).
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { MailSettingsView } from '@portcullis/api';
import { READ_ONLY_REASON, cancelFreshAuth } from '@portcullis/ui';
import { SensitiveCard, FOOTER_WORDS, PW_AGAIN, PW_CLEARED } from './sensitive-card';
import { everydayBody } from '../../../lib/hub-settings/mail/body';
import { AXE_RULES, stubWide, type Sent } from '../../../test/test-render';
import { renderPage, servePage } from '../../../test/instance-render';
import { mailPanelView } from '../../../test/fixtures/mail-settings';
import { countsInvalidated, refusal, seedCounts } from '../../../test/signin-cards';
import { FA, fakePopup } from '../../ssh/test-helpers';
import { IMPERSONATING, json, makeSession, type Route } from '../../../../../packages/ui/test/session-fixture';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/settings',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

const PUT = 'PUT /api/mail/settings';
const PW = 's3cret-Relay!';

const RELAY = { host: 'smtp.relay.example.net', port: 587, username: 'u', spf_include: '', password_set: true };
const view = (over: Partial<MailSettingsView> = {}) =>
  mailPanelView({ relay: RELAY, dkim_rotate: '4320h', former_retention: '720h', ...over });

function serve(routes: Record<string, Route> = {}, impersonating = false): Sent[] {
  return servePage({
    session: makeSession({ fresh_auth: FA, ...(impersonating ? { impersonation: IMPERSONATING } : {}) }),
    routes: {
      'GET /api/nav-counts': () => json({}),
      'GET /api/mail/settings': () => json({}),
      [PUT]: () => json(view()),
      ...routes,
    },
  });
}

/** <SensitiveCard> whose view a test changes in place (setView: a refetch), below the page's providers. */
let setView: (v: MailSettingsView) => void = () => undefined;
function Harness({ v: initial }: { v: MailSettingsView }) {
  const [v, set] = React.useState(initial);
  React.useEffect(() => {
    setView = set;
  }, []);
  return <SensitiveCard v={v} />;
}

function mount(v: MailSettingsView = view()) {
  return renderPage(<SensitiveCard v={v} />);
}

const card = () => screen.findByRole('region', { name: 'Relay, DKIM rotation and former accounts' });
const q = <T extends HTMLElement = HTMLElement>(c: HTMLElement, s: string) => c.querySelector<T>(s)!;
const save = (c: HTMLElement) => q<HTMLButtonElement>(c, '[data-mail-act="sensitive-save"]');
const pw = (c: HTMLElement) => q<HTMLInputElement>(c, '#mail-relay-pw');
const words = (c: HTMLElement) => q(c, '[data-card-changes]');
const writes = (sent: Sent[]) => sent.filter((s) => s.method !== 'GET');
/** No trace of the typed password anywhere: inputs, text, URL, storage. */
function noPassword(secret = PW) {
  for (const el of Array.from(document.querySelectorAll('input'))) expect(el.value).not.toContain(secret);
  expect(document.body.innerHTML).not.toContain(secret);
  expect(location.href).not.toContain(secret);
  for (const s of [localStorage, sessionStorage])
    for (let i = 0; i < s.length; i++) expect(s.getItem(s.key(i)!) ?? '').not.toContain(secret);
}

beforeEach(() => stubWide(true));
afterEach(() => {
  cancelFreshAuth();
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('<SensitiveCard>', () => {
  it('fields, placeholder, lock icon and the facts', async () => {
    serve();
    const { container } = mount();
    const c = await card();
    expect(c).toHaveAttribute('id', 'mail-sensitive');
    expect(c).toHaveAttribute('data-mail-sensitive');
    expect(c).toHaveTextContent('These change where all mail goes and how long data is kept.');

    const none = within(c).getByRole('checkbox', { name: 'No relay (direct delivery)' });
    expect(none).toHaveAttribute('data-mail-relay-none');
    expect(none).not.toBeChecked();
    const host = within(c).getByRole('textbox', { name: 'Relay host' });
    expect(host).toHaveAttribute('id', 'mail-relay-host');
    expect(host).toHaveAttribute('data-mail-relay-host');
    expect(host).toHaveValue('smtp.relay.example.net');
    const port = within(c).getByRole('spinbutton', { name: 'Relay port' });
    expect(port).toHaveAttribute('id', 'mail-relay-port');
    expect(port).toHaveAttribute('data-mail-relay-port');
    expect(port).toHaveValue(587);
    expect(port).toHaveAttribute('min', '1');
    expect(port).toHaveAttribute('max', '65535');
    const user = within(c).getByRole('textbox', { name: 'Relay user' });
    expect(user).toHaveAttribute('id', 'mail-relay-user');
    expect(user).toHaveAttribute('data-mail-relay-user');
    expect(user).toHaveValue('u');
    const spf = within(c).getByRole('textbox', { name: 'SPF include (optional)' });
    expect(spf).toHaveAttribute('id', 'mail-relay-spf');
    expect(spf).toHaveAttribute('data-mail-relay-spf');

    // The password: write-only, empty, the state beside it.
    const p = pw(c);
    expect(within(c).getByLabelText('Relay password')).toBe(p);
    expect(p).toHaveAttribute('data-mail-relay-pw');
    expect(p).toHaveAttribute('type', 'password');
    expect(p).toHaveAttribute('autocomplete', 'new-password');
    expect(p).toHaveAttribute('placeholder', 'leave empty to keep it');
    expect(p).toHaveValue('');
    const state = q(c, '[data-mail-relay-pw-state]');
    expect(state.textContent).toBe('set');
    expect(state.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(within(c).getByRole('checkbox', { name: 'Clear it' })).not.toBeChecked();

    const dkim = within(c).getByRole('textbox', { name: 'DKIM keys rotate every' });
    expect(dkim).toHaveAttribute('id', 'mail-dkim-rotate');
    expect(dkim).toHaveAttribute('data-mail-dkim-rotate-in');
    expect(dkim).toHaveValue('4320h');
    const former = within(c).getByRole('textbox', { name: 'Former accounts kept for' });
    expect(former).toHaveAttribute('id', 'mail-former-retention');
    expect(former).toHaveAttribute('data-mail-former-retention-in');
    expect(former).toHaveValue('720h');
    expect(within(c).getAllByText('24h–8760h')).toHaveLength(2);

    // A fresh sign-in: the words at no changes, the lock on Save.
    expect(FOOTER_WORDS).toBe('Saving asks for a fresh sign-in with your security key');
    expect(words(c).textContent).toBe(FOOTER_WORDS);
    const s = within(c).getByRole('button', { name: 'Save (needs a fresh sign-in)' });
    expect(s).toBe(save(c));
    expect(s.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(s).toBeDisabled();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // No relay: the four relay fields (and the password) are off.
    await userEvent.click(none);
    for (const el of [host, port, user, spf, p]) expect(el).toBeDisabled();
    expect(words(c).textContent).toBe('1 change');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('no password set: the state says none, no Clear it', async () => {
    serve();
    mount(view({ relay: { ...RELAY, password_set: false } }));
    const c = await card();
    expect(q(c, '[data-mail-relay-pw-state]').textContent).toBe('none');
    expect(within(c).queryByRole('checkbox', { name: 'Clear it' })).toBeNull();
  });

  it('save opens the sign-in window in the click, then PUTs the old keys with the proof', async () => {
    const { open, answer } = fakePopup();
    const sent = serve();
    const { client, container } = mount();
    seedCounts(client);
    const c = await card();
    const dkim = within(c).getByRole('textbox', { name: 'DKIM keys rotate every' });
    await userEvent.clear(dkim);
    await userEvent.type(dkim, '2160h');
    await userEvent.type(pw(c), PW);
    expect(words(c).textContent).toBe('2 changes');
    // Uncontrolled: the typed value is never mirrored into the value attribute or the markup.
    expect(pw(c)).toHaveValue(PW);
    expect(pw(c).getAttribute('value') ?? '').toBe('');
    expect(container.innerHTML).not.toContain(PW);

    // The popup opens before the click handler returns: no await first.
    fireEvent.click(save(c));
    expect(open).toHaveBeenCalledTimes(1);
    expect(writes(sent)).toEqual([]);
    await act(() => answer('the-code'));
    await waitFor(() => expect(writes(sent)).toHaveLength(1));
    const w = writes(sent)[0]!;
    expect(w.method).toBe('PUT');
    expect(w.path).toBe('/api/mail/settings');
    const body = w.body as Record<string, unknown>;
    // The everyday part is the server's saved values (ruling 6), then the card, then the proof.
    expect(body).toEqual({
      ...everydayBody(view()),
      dkim_rotate: '2160h',
      former_retention: '720h',
      relay: { host: 'smtp.relay.example.net', port: 587, username: 'u', spf_include: '', password: PW },
      code: 'the-code',
      code_verifier: expect.any(String),
      nonce: expect.any(String),
    });

    expect(await screen.findAllByText('Mail settings saved.')).not.toHaveLength(0);
    await waitFor(() => expect(pw(c)).toHaveValue(''));
    expect(words(c).textContent).toBe(FOOTER_WORDS);
    await waitFor(() => expect(countsInvalidated(client)).toBe(true));
    noPassword();

    // Untyped: the relay has no password key (the saved one is kept).
    const host = within(c).getByRole('textbox', { name: 'Relay host' });
    await userEvent.type(host, 'x');
    fireEvent.click(save(c));
    expect(open).toHaveBeenCalledTimes(2);
    await act(() => answer('code-2'));
    await waitFor(() => expect(writes(sent)).toHaveLength(2));
    const relay = (writes(sent)[1]!.body as { relay: Record<string, unknown> }).relay;
    expect(relay.host).toBe('smtp.relay.example.netx');
    expect(Object.keys(relay)).not.toContain('password');
  });

  it('cancelled sign-in keeps the draft; the password is dropped on discard, save, refusal and pagehide', async () => {
    const { open, answer } = fakePopup();
    let answerPut: () => Response = () => refusal(403, 'A fresh sign-in is required.', 'fresh_auth_required');
    const sent = serve({ [PUT]: () => answerPut() });
    mount();
    const c = await card();
    // The SPF include (not where mail goes): still, a dropped password makes the draft wait.
    const spf = within(c).getByRole('textbox', { name: 'SPF include (optional)' });
    const dkim = within(c).getByRole('textbox', { name: 'DKIM keys rotate every' });
    await userEvent.type(spf, 'relay.example.com');
    await userEvent.clear(dkim);
    await userEvent.type(dkim, '2160h');
    await userEvent.type(pw(c), PW);
    expect(words(c).textContent).toBe('3 changes');

    // Cancelled: nothing sent, everything kept, nothing shown.
    fireEvent.click(save(c));
    expect(open).toHaveBeenCalledTimes(1);
    act(() => cancelFreshAuth());
    await waitFor(() => expect(save(c).hasAttribute('aria-disabled')).toBe(false));
    expect(writes(sent)).toEqual([]);
    expect(spf).toHaveValue('relay.example.com');
    expect(pw(c)).toHaveValue(PW);
    expect(words(c).textContent).toBe('3 changes');
    expect(within(c).queryByRole('alert')).toBeNull();

    // The Hub answers fresh_auth_required anyway (an expired proof): the
    // password dropped, the rest kept, and the draft waits for it (no FreshNote).
    fireEvent.click(save(c));
    await act(() => answer('old-code'));
    await waitFor(() => expect(c).toHaveTextContent('A fresh sign-in is required.'));
    expect(pw(c)).toHaveValue('');
    expect(c).toHaveTextContent(PW_AGAIN);
    expect(save(c)).toBeDisabled();
    expect(within(c).queryByRole('button', { name: 'Confirm with a fresh sign-in' })).toBeNull();
    expect(spf).toHaveValue('relay.example.com');
    expect(words(c).textContent).toBe('2 changes');
    expect(writes(sent)).toHaveLength(1);
    noPassword();
    // Retyped: Save is on again; a cancelled retry keeps it.
    await userEvent.type(pw(c), PW);
    expect(save(c)).not.toBeDisabled();
    expect(c).not.toHaveTextContent(PW_AGAIN);
    fireEvent.click(save(c));
    expect(open).toHaveBeenCalledTimes(3);
    act(() => cancelFreshAuth());
    await waitFor(() => expect(save(c).hasAttribute('aria-disabled')).toBe(false));
    expect(pw(c)).toHaveValue(PW);

    // A hostile refusal that echoes the password, at its field: shown without it.
    answerPut = () => json({ error: `relay refused the password ${PW}`, field: 'relay.password' }, 400);
    fireEvent.click(save(c));
    await act(() => answer('c3'));
    await waitFor(() => expect(c).toHaveTextContent('relay refused the password'));
    expect(pw(c)).toHaveValue('');
    expect(pw(c)).toHaveAttribute('aria-invalid', 'true');
    expect(save(c)).toBeDisabled();
    noPassword();

    // A field refusal lands under its field.
    answerPut = () => json({ error: 'dkim_rotate: too short', field: 'dkim_rotate' }, 400);
    await userEvent.type(pw(c), PW);
    fireEvent.click(save(c));
    await act(() => answer('c4'));
    await waitFor(() => expect(dkim).toHaveAttribute('aria-invalid', 'true'));
    expect(document.getElementById(dkim.getAttribute('aria-errormessage')!)).toHaveTextContent(
      'dkim_rotate: too short'
    );

    // A blocked pop-up: Plan 1's words inline; nothing sent.
    const before = writes(sent).length;
    open.mockImplementation(() => null);
    await userEvent.type(pw(c), PW);
    fireEvent.click(save(c));
    await waitFor(() =>
      expect(c).toHaveTextContent('Allow pop-ups for this page: the fresh sign-in opens in a small window.')
    );
    expect(writes(sent)).toHaveLength(before);
    noPassword();

    // Discard drops it.
    await userEvent.type(pw(c), PW);
    await userEvent.click(within(c).getByRole('button', { name: 'Discard' }));
    expect(pw(c)).toHaveValue('');
    expect(words(c).textContent).toBe(FOOTER_WORDS);
    noPassword();

    // pagehide drops it.
    await userEvent.type(pw(c), PW);
    expect(words(c).textContent).toBe('1 change');
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(pw(c)).toHaveValue('');
    noPassword();
  });

  it('a new relay host waits for its password again after it was dropped', async () => {
    const { open, answer } = fakePopup();
    let answerPut: () => Response = () => refusal(403, 'A fresh sign-in is required.', 'fresh_auth_required');
    const sent = serve({ [PUT]: () => answerPut() });
    mount();
    const c = await card();
    const host = within(c).getByRole('textbox', { name: 'Relay host' });
    await userEvent.clear(host);
    await userEvent.type(host, 'relay.example.com');
    await userEvent.type(pw(c), PW);
    expect(words(c).textContent).toBe('2 changes');

    // An expired proof drops the password: the new host now waits for it.
    fireEvent.click(save(c));
    await act(() => answer('old-code'));
    await waitFor(() => expect(pw(c)).toHaveAttribute('aria-invalid', 'true'));
    expect(pw(c)).toHaveValue('');
    expect(document.getElementById(pw(c).getAttribute('aria-errormessage')!)).toHaveTextContent(PW_AGAIN);
    expect(PW_AGAIN).toBe('Type the relay password again, tick Clear it, or Discard.');
    expect(save(c)).toBeDisabled();
    // No FreshNote retry to fire, and a Save click sends nothing.
    expect(within(c).queryByRole('button', { name: 'Confirm with a fresh sign-in' })).toBeNull();
    fireEvent.click(save(c));
    expect(open).toHaveBeenCalledTimes(1);
    expect(writes(sent)).toHaveLength(1);
    noPassword();

    // Typing and then emptying it again: still waiting.
    await userEvent.type(pw(c), 'x');
    expect(save(c)).not.toBeDisabled();
    await userEvent.clear(pw(c));
    expect(save(c)).toBeDisabled();

    // Retyped: the save goes out with the new host and its password.
    answerPut = () => json(view());
    await userEvent.type(pw(c), PW);
    fireEvent.click(save(c));
    expect(open).toHaveBeenCalledTimes(2);
    await act(() => answer('new-code'));
    await waitFor(() => expect(writes(sent)).toHaveLength(2));
    const relays = writes(sent).map((w) => (w.body as { relay: Record<string, unknown> }).relay);
    for (const r of relays) {
      expect(r.host).toBe('relay.example.com');
      expect(r.password).toBe(PW);
    }
    expect(await screen.findAllByText('Mail settings saved.')).not.toHaveLength(0);
  });

  it('an expired proof with the relay unchanged waits for the password; retyped, the save carries it', async () => {
    const { open, answer } = fakePopup();
    let answerPut: () => Response = () => refusal(403, 'A fresh sign-in is required.', 'fresh_auth_required');
    const sent = serve({ [PUT]: () => answerPut() });
    mount();
    const c = await card();
    const dkim = within(c).getByRole('textbox', { name: 'DKIM keys rotate every' });
    await userEvent.clear(dkim);
    await userEvent.type(dkim, '2160h');
    await userEvent.type(pw(c), PW);
    expect(words(c).textContent).toBe('2 changes');

    // The expired proof: the password went with that PUT and is dropped.
    fireEvent.click(save(c));
    await act(() => answer('old-code'));
    await waitFor(() => expect(pw(c)).toHaveAttribute('aria-invalid', 'true'));
    expect(writes(sent)).toHaveLength(1);
    expect((writes(sent)[0]!.body as { relay: Record<string, unknown> }).relay.password).toBe(PW);
    expect(pw(c)).toHaveValue('');
    expect(document.getElementById(pw(c).getAttribute('aria-errormessage')!)).toHaveTextContent(PW_AGAIN);
    expect(c).toHaveTextContent('A fresh sign-in is required.');
    expect(c).not.toHaveTextContent(PW_CLEARED);
    expect(save(c)).toBeDisabled();
    expect(within(c).queryByRole('button', { name: 'Confirm with a fresh sign-in' })).toBeNull();
    // A Save click sends nothing and opens no window.
    fireEvent.click(save(c));
    expect(open).toHaveBeenCalledTimes(1);
    expect(writes(sent)).toHaveLength(1);
    noPassword();

    // Retyped: the save carries the password and the DKIM change.
    answerPut = () => json(view());
    await userEvent.type(pw(c), PW);
    expect(save(c)).not.toBeDisabled();
    expect(c).not.toHaveTextContent(PW_AGAIN);
    fireEvent.click(save(c));
    expect(open).toHaveBeenCalledTimes(2);
    await act(() => answer('new-code'));
    await waitFor(() => expect(writes(sent)).toHaveLength(2));
    const body = writes(sent)[1]!.body as { dkim_rotate: string; relay: Record<string, unknown> };
    expect(body.dkim_rotate).toBe('2160h');
    expect(body.relay.password).toBe(PW);
    expect(await screen.findAllByText('Mail settings saved.')).not.toHaveLength(0);
    await waitFor(() => expect(pw(c)).toHaveValue(''));
    expect(c).not.toHaveTextContent(PW_AGAIN);
    noPassword();
  });

  it('a cancelled sign-in after a relay host edit keeps the password: Save on, no "type it again"', async () => {
    const { open } = fakePopup();
    const sent = serve();
    mount();
    const c = await card();
    const host = within(c).getByRole('textbox', { name: 'Relay host' });
    await userEvent.clear(host);
    await userEvent.type(host, 'relay.example.com');
    await userEvent.type(pw(c), PW);
    fireEvent.click(save(c));
    expect(open).toHaveBeenCalledTimes(1);
    act(() => cancelFreshAuth());
    await waitFor(() => expect(save(c).hasAttribute('aria-disabled')).toBe(false));
    expect(writes(sent)).toEqual([]);
    expect(pw(c)).toHaveValue(PW);
    expect(save(c)).not.toBeDisabled();
    expect(words(c).textContent).toBe('2 changes');
    expect(c).not.toHaveTextContent(PW_AGAIN);
    expect(c).not.toHaveTextContent(PW_CLEARED);
    expect(pw(c)).not.toHaveAttribute('aria-invalid');
  });

  it('a refetch drops the password of a new host; Clear it or Discard lift the wait', async () => {
    serve();
    renderPage(<Harness v={view()} />);
    const c = await card();
    await userEvent.clear(within(c).getByRole('textbox', { name: 'Relay user' }));
    await userEvent.type(within(c).getByRole('textbox', { name: 'Relay user' }), 'other');
    await userEvent.type(pw(c), PW);
    // A refetch with a changed view (the everyday card saved).
    act(() => setView(view({ limits: { recipients_per_hour: 5, recipients_per_day: 50 } })));
    await waitFor(() => expect(pw(c)).toHaveValue(''));
    expect(save(c)).toBeDisabled();
    expect(c).toHaveTextContent(PW_AGAIN);
    // Clear it: nothing is sent to the new relay, so Save is on.
    await userEvent.click(within(c).getByRole('checkbox', { name: 'Clear it' }));
    expect(save(c)).not.toBeDisabled();
    expect(c).not.toHaveTextContent(PW_AGAIN);
    await userEvent.click(within(c).getByRole('checkbox', { name: 'Clear it' }));
    expect(save(c)).not.toBeDisabled();
    // Discard ends it too.
    await userEvent.click(within(c).getByRole('button', { name: 'Discard' }));
    expect(words(c).textContent).toBe(FOOTER_WORDS);
    expect(c).not.toHaveTextContent(PW_AGAIN);
  });

  it('an expired proof on a password-only change leaves no dead retry', async () => {
    const { answer } = fakePopup();
    serve({ [PUT]: () => refusal(403, 'A fresh sign-in is required.', 'fresh_auth_required') });
    mount();
    const c = await card();
    await userEvent.type(pw(c), PW);
    fireEvent.click(save(c));
    await act(() => answer());
    await waitFor(() => expect(within(c).getByRole('alert')).toHaveTextContent('A fresh sign-in is required.'));
    expect(words(c).textContent).toBe(FOOTER_WORDS);
    expect(within(c).queryByRole('button', { name: 'Confirm with a fresh sign-in' })).toBeNull();
    expect(c).toHaveTextContent(PW_CLEARED);
    noPassword();
  });

  it('no relay sends relay null; Clear it sends an empty password', async () => {
    const { answer } = fakePopup();
    const sent = serve();
    mount();
    let c = await card();
    await userEvent.click(within(c).getByRole('checkbox', { name: 'No relay (direct delivery)' }));
    fireEvent.click(save(c));
    await act(() => answer());
    await waitFor(() => expect(writes(sent)).toHaveLength(1));
    expect((writes(sent)[0]!.body as { relay: unknown }).relay).toBeNull();
    cleanup();

    mount();
    c = await card();
    await userEvent.click(within(c).getByRole('checkbox', { name: 'Clear it' }));
    expect(pw(c)).toBeDisabled();
    expect(words(c).textContent).toBe('1 change');
    fireEvent.click(save(c));
    await act(() => answer());
    await waitFor(() => expect(writes(sent)).toHaveLength(2));
    expect((writes(sent)[1]!.body as { relay: { password: string } }).relay.password).toBe('');
  });

  it('values the Hub would refuse are caught at the field', async () => {
    serve();
    mount();
    const c = await card();
    const port = within(c).getByRole('spinbutton', { name: 'Relay port' });
    await userEvent.clear(port);
    await userEvent.type(port, '70000');
    expect(port).toHaveAttribute('aria-invalid', 'true');
    expect(document.getElementById(port.getAttribute('aria-errormessage')!)).toHaveTextContent('1 to 65535.');
    const former = within(c).getByRole('textbox', { name: 'Former accounts kept for' });
    await userEvent.clear(former);
    await userEvent.type(former, '1h');
    expect(document.getElementById(former.getAttribute('aria-errormessage')!)).toHaveTextContent('24h to 8760h.');
    expect(save(c)).toBeDisabled();
  });

  it('impersonating: read-only, nothing sent', async () => {
    const sent = serve({}, true);
    mount();
    const c = await card();
    await waitFor(() => expect(c).toHaveTextContent(READ_ONLY_REASON));
    expect(save(c)).toBeDisabled();
    expect(within(c).getByRole('button', { name: 'Discard' })).toBeDisabled();
    expect(pw(c)).toBeDisabled();
    expect(within(c).getByRole('textbox', { name: 'Relay host' })).toBeDisabled();
    expect(writes(sent)).toEqual([]);
  });
});
