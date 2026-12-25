/**
 * Plan 7g Task 3: Settings → SSH (the old web/ssh.js renderSettings() in
 * #ssh-settings-root): the switch and the default lifetime behind the
 * card's Save (the lock icon: the Hub asks for a fresh sign-in when SSH is
 * switched on or the lifetime raised, and the Save then offers the retry
 * inline), the CA fingerprints and public keys with Copy, the Hub's
 * problems and the status line.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { SSHSettingsView } from '@portcullis/api';
import { READ_ONLY_REASON, cancelFreshAuth } from '@portcullis/ui';
import { AXE_RULES, linkHref, stubWide } from '../../../test/test-render';
import { countsInvalidated, seedCounts } from '../../../test/signin-cards';
import { IMPERSONATING, json, makeSession } from '../../../../../packages/ui/test/session-fixture';
import { FA, fakePopup, renderSSH, serveSSH, writes } from '../../ssh/test-helpers';
import { SectionStatusLine, SectionStatusProvider } from '../section-status';
import { SshSection } from '../sections/ssh';
import { FRESH_RAISE_TTL, FRESH_TURN_ON, SSH_SAVED, changesText, freshText } from './ssh-section';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/settings',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => stubWide(true));
afterEach(() => {
  cancelFreshAuth();
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const USER_CA = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIUserCA portcullis-user-ca';
const USER_CA_2 = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIUserCAnext portcullis-user-ca-next';
const HOST_CA = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHostCA portcullis-host-ca';
const USER_FP = 'SHA256:k2vAbCdEfGhIjKlMnOpQrStUvWxYz0123456789Q9cE';
const HOST_FP = 'SHA256:7LrAbCdEfGhIjKlMnOpQrStUvWxYz012345678mA0w';
// A 700-character key: one line that wraps, copied exactly.
const LONG_KEY = 'ssh-rsa ' + 'A'.repeat(700 - 'ssh-rsa '.length - ' portcullis-host-ca'.length) + ' portcullis-host-ca';

function settings(over: Partial<SSHSettingsView> = {}): SSHSettingsView {
  return {
    enabled: true,
    default_ttl_hours: 8,
    user_cas: [USER_CA],
    host_cas: [HOST_CA],
    user_ca_fp: USER_FP,
    host_ca_fp: HOST_FP,
    problems: [],
    cli_client_ready: true,
    ...over,
  };
}

const FRESH = () =>
  new Response(JSON.stringify({ error: 'A fresh sign-in is required.' }), {
    status: 403,
    headers: { 'Content-Type': 'application/json', 'X-Portcullis-Error-Kind': 'fresh_auth_required' },
  });

function mount(routes: Parameters<typeof serveSSH>[0], opts: { impersonating?: boolean } = {}) {
  const sent = serveSSH({
    ...(opts.impersonating ? { 'GET /api/session': () => json(makeSession({ fresh_auth: FA, impersonation: IMPERSONATING })) } : {}),
    ...routes,
  });
  const view = renderSSH(
    <SectionStatusProvider>
      <SectionStatusLine />
      <SshSection query={new URLSearchParams()} />
    </SectionStatusProvider>
  );
  seedCounts(view.client);
  return { ...view, sent };
}

const words = () => document.querySelector('[data-card-changes]')!.textContent;
const status = () => document.querySelector('[data-settings-status]')!.textContent;
const saveBtn = () => screen.getByRole('button', { name: 'Save (needs a fresh sign-in)' });

describe('<SSHSection>', () => {
  it('renders the SSH card in #ssh-settings-root', async () => {
    const { container } = mount({
      'GET /api/ssh/settings': () => json(settings({ user_cas: [USER_CA, USER_CA_2] })),
    });
    const card = await screen.findByRole('region', { name: 'SSH' });
    const root = container.querySelector('#ssh-settings-root')!;
    expect(root.contains(card)).toBe(true);
    expect(card.id).toBe('ssh');
    expect(card.textContent).toContain(
      'Whether SSH access is on, the certificates’ default lifetime and the certificate authorities’ public keys. Hosts, grants and certificates are in Access → SSH access.'
    );
    expect(linkHref(within(card).getByRole('link', { name: 'Access → SSH access' }))).toBe('/access/?section=ssh');

    // The fields.
    const sw = within(card).getByRole('switch', { name: 'SSH access is on' }) as HTMLInputElement;
    expect(sw.hasAttribute('data-ssh-enabled')).toBe(true);
    expect(sw.checked).toBe(true);
    expect(sw).toHaveAccessibleDescription('Off: no certificates are signed; Access → SSH access is disabled.');
    const ttl = within(card).getByRole('combobox', { name: 'Default certificate lifetime' }) as HTMLSelectElement;
    expect(Array.from(ttl.options).map((o) => o.textContent)).toEqual(Array.from({ length: 12 }, (_, i) => `${i + 1} h`));
    expect(ttl.value).toBe('8');
    expect(ttl).toHaveAccessibleDescription('People can ask for less when they sign in with portcullis login.');

    // The facts: both fingerprints short, the full one in title and aria-label; the CLI badge's word.
    expect(within(card).getByRole('heading', { name: 'Certificate authorities' })).toBeTruthy();
    const facts = card.querySelector('dl')!;
    const user = within(facts).getByText('SHA256:k2vA…Q9cE');
    expect(user.getAttribute('title')).toBe(USER_FP);
    expect(user.getAttribute('aria-label')).toBe(USER_FP);
    const host = within(facts).getByText('SHA256:7LrA…mA0w');
    expect(host.getAttribute('title')).toBe(HOST_FP);
    expect(host.getAttribute('aria-label')).toBe(HOST_FP);
    expect(facts.textContent).toContain('CLI sign-in client');
    expect(facts.textContent).toContain('ready');
    expect(facts.textContent).not.toContain('not ready');

    // Both key lines (one per key: two user CAs during a rotation), each with Copy.
    expect(within(card).getByRole('heading', { name: 'User CA public key (for TrustedUserCAKeys)' })).toBeTruthy();
    expect(within(card).getByRole('heading', { name: 'Host CA public key (for @cert-authority)' })).toBeTruthy();
    for (const k of [USER_CA, USER_CA_2, HOST_CA]) expect(within(card).getByText(k).tagName).toBe('CODE');
    expect(within(card).getAllByRole('button', { name: /^Copy the / })).toHaveLength(3);

    // The footer: the lock icon, nothing to save yet.
    expect(words()).toBe('No changes');
    expect(saveBtn()).toBeDisabled();
    expect(status()).toBe('SSH access is on · certificates last 8 h by default');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('switch then Save: fresh needed shows the note; retry in the click', async () => {
    let view = settings({ enabled: false });
    const { container, sent, client } = mount({
      'GET /api/ssh/settings': () => json(view),
      'PUT /api/ssh/settings': async (req) => {
        const b = await req.clone().json();
        if (!b.code) return FRESH();
        view = settings({ enabled: b.enabled, default_ttl_hours: b.default_ttl_hours });
        return json(view);
      },
    });
    const sw = (await screen.findByRole('switch', { name: 'SSH access is off' })) as HTMLInputElement;
    expect(status()).toBe('SSH access is off');
    await userEvent.click(sw);
    expect(screen.getByRole('switch', { name: 'SSH access is on' })).toBe(sw);
    expect(words()).toBe('SSH access switched on');

    // The first Save goes out without a proof; the Hub asks for one.
    const { open } = fakePopup();
    fireEvent.click(saveBtn());
    expect(open).not.toHaveBeenCalled();
    const note = await waitFor(() => {
      const n = container.querySelector<HTMLElement>('[data-ssh-fresh]');
      if (!n) throw new Error('no note');
      return n;
    });
    expect(writes(sent)).toHaveLength(1);
    expect(writes(sent)[0]!.body).toEqual({ enabled: true, default_ttl_hours: 8 });
    // The amber note in the card's body (between the fields and the facts), in its own words, announced; no red line.
    expect(note.querySelector('p')!.textContent).toBe(FRESH_TURN_ON);
    expect(note.parentElement!.getAttribute('role')).toBe('status');
    const card = screen.getByRole('region', { name: 'SSH' });
    expect(sw.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const facts = within(card).getByRole('heading', { name: 'Certificate authorities' });
    expect(note.compareDocumentPosition(facts) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(card.querySelector('[data-card-changes]')!.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(words()).toBe('SSH access switched on');
    await waitFor(() => expect(countsInvalidated(client)).toBe(true));
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // A cancelled sign-in: the draft stays, nothing new shows, nothing is sent.
    fireEvent.click(within(note).getByRole('button', { name: 'Confirm with a fresh sign-in' }));
    expect(open).toHaveBeenCalledTimes(1);
    cancelFreshAuth();
    await waitFor(() => expect(within(note).getByRole('button', { name: 'Confirm with a fresh sign-in' })).not.toBeDisabled());
    expect(words()).toBe('SSH access switched on');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(note.querySelector('p')!.textContent).toBe(FRESH_TURN_ON);
    expect(writes(sent)).toHaveLength(1);

    // Again: the window opens before the click returns, then the proof goes with the same body.
    // Save is busy while it runs: no second proof-less PUT.
    seedCounts(client);
    const again = fakePopup();
    fireEvent.click(within(note).getByRole('button', { name: 'Confirm with a fresh sign-in' }));
    expect(again.open).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(saveBtn().getAttribute('aria-disabled')).toBe('true'));
    fireEvent.click(saveBtn());
    expect(writes(sent)).toHaveLength(1);
    await again.answer('proof-ssh');
    expect(await screen.findByText(SSH_SAVED)).toBeTruthy();
    expect(writes(sent)).toHaveLength(2);
    expect(writes(sent)[1]!.body).toMatchObject({ enabled: true, default_ttl_hours: 8, code: 'proof-ssh' });
    await waitFor(() => expect(container.querySelector('[data-ssh-fresh]')).toBeNull());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(words()).toBe('No changes');
    expect(countsInvalidated(client)).toBe(true);
    await waitFor(() => expect(status()).toBe('SSH access is on · certificates last 8 h by default'));
  });

  it('a draft edited while the sign-in window is open stays after the retry saves the refused body', async () => {
    let view = settings({ enabled: false, default_ttl_hours: 8 });
    const { container, sent } = mount({
      'GET /api/ssh/settings': () => json(view),
      'PUT /api/ssh/settings': async (req) => {
        const b = await req.clone().json();
        // Switching on or raising the lifetime needs the proof (as the Hub).
        if (!b.code && ((b.enabled && !view.enabled) || b.default_ttl_hours > view.default_ttl_hours!)) return FRESH();
        view = settings({ enabled: b.enabled, default_ttl_hours: b.default_ttl_hours });
        return json(view);
      },
    });
    await userEvent.click(await screen.findByRole('switch', { name: 'SSH access is off' }));
    fakePopup();
    fireEvent.click(saveBtn());
    const note = await waitFor(() => {
      const n = container.querySelector<HTMLElement>('[data-ssh-fresh]');
      if (!n) throw new Error('no note');
      return n;
    });

    // The window opens; meanwhile the admin lowers the lifetime.
    const popup = fakePopup();
    fireEvent.click(within(note).getByRole('button', { name: 'Confirm with a fresh sign-in' }));
    const ttl = screen.getByRole('combobox', { name: 'Default certificate lifetime' }) as HTMLSelectElement;
    await userEvent.selectOptions(ttl, '4');
    await popup.answer('proof-ssh');
    expect(await screen.findByText(SSH_SAVED)).toBeTruthy();
    // The retry sent the refused body, with the proof.
    expect(writes(sent)[1]!.body).toMatchObject({ enabled: true, default_ttl_hours: 8, code: 'proof-ssh' });

    // The newer draft stays, on top of what the Hub holds now: only the lifetime differs, and it can be saved.
    await waitFor(() => expect(status()).toBe('SSH access is on · certificates last 8 h by default'));
    expect(ttl.value).toBe('4');
    expect((screen.getByRole('switch', { name: 'SSH access is on' }) as HTMLInputElement).checked).toBe(true);
    expect(words()).toBe('1 change');
    expect(saveBtn()).not.toBeDisabled();
    // Nothing sent the newer draft by itself: only the refused PUT and its retry so far.
    expect(writes(sent)).toHaveLength(2);
    await userEvent.click(saveBtn());
    await waitFor(() => expect(writes(sent)).toHaveLength(3));
    expect(writes(sent)[2]!.body).toEqual({ enabled: true, default_ttl_hours: 4 });
    await waitFor(() => expect(words()).toBe('No changes'));
  });

  it('lowering the lifetime saves without a proof and toasts', async () => {
    let view = settings({ default_ttl_hours: 8 });
    const { sent, client } = mount({
      'GET /api/ssh/settings': () => json(view),
      'PUT /api/ssh/settings': async (req) => {
        view = settings(await req.clone().json());
        return json(view);
      },
    });
    const ttl = (await screen.findByRole('combobox', { name: 'Default certificate lifetime' })) as HTMLSelectElement;
    const { open } = fakePopup();
    await userEvent.selectOptions(ttl, '4');
    expect(words()).toBe('1 change');
    await userEvent.click(saveBtn());
    expect(await screen.findByText(SSH_SAVED)).toBeTruthy();
    expect(open).not.toHaveBeenCalled();
    expect(writes(sent)).toHaveLength(1);
    expect(writes(sent)[0]!.body).toEqual({ enabled: true, default_ttl_hours: 4 });
    expect(document.querySelector('[data-ssh-fresh]')).toBeNull();
    expect(words()).toBe('No changes');
    expect(countsInvalidated(client)).toBe(true);
    await waitFor(() => expect(status()).toBe('SSH access is on · certificates last 4 h by default'));
  });

  it('raising the lifetime: the note in its own words; another refusal stays under the footer', async () => {
    let fail = false;
    const { container, sent } = mount({
      'GET /api/ssh/settings': () => json(settings({ default_ttl_hours: 8 })),
      'PUT /api/ssh/settings': () => (fail ? new Response('ssh: store down', { status: 500 }) : FRESH()),
    });
    const ttl = (await screen.findByRole('combobox', { name: 'Default certificate lifetime' })) as HTMLSelectElement;
    await userEvent.selectOptions(ttl, '10');
    await userEvent.click(saveBtn());
    const note = await waitFor(() => {
      const n = container.querySelector<HTMLElement>('[data-ssh-fresh]');
      if (!n) throw new Error('no note');
      return n;
    });
    expect(note.querySelector('p')!.textContent).toBe(FRESH_RAISE_TTL);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(writes(sent)[0]!.body).toEqual({ enabled: true, default_ttl_hours: 10 });

    // Another draft: the note (and its retry for the old body) goes.
    await userEvent.selectOptions(ttl, '4');
    expect(container.querySelector('[data-ssh-fresh]')).toBeNull();
    fail = true;
    await userEvent.click(saveBtn());
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('ssh: store down');
    expect(document.querySelector('[data-card-changes]')!.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelector('[data-ssh-fresh]')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('Copy copies the exact key', async () => {
    const { container } = mount({ 'GET /api/ssh/settings': () => json(settings({ host_cas: [LONG_KEY] })) });
    await screen.findByRole('region', { name: 'SSH' });
    expect(LONG_KEY).toHaveLength(700);
    const line = screen.getByText(LONG_KEY);
    // It wraps (break-all), never a scroll of its own.
    expect(line.className).toContain('break-all');
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await userEvent.click(screen.getByRole('button', { name: 'Copy the host CA public key 1' }));
    expect(writeText).toHaveBeenCalledWith(LONG_KEY);
    expect(await screen.findByText('Copied.')).toBeTruthy();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('problems note and status line', async () => {
    const { container } = mount({
      'GET /api/ssh/settings': () =>
        json(settings({ enabled: true, default_ttl_hours: 12, problems: ['The host CA key is missing.', 'Keycloak is unreachable.'] })),
    });
    const card = await screen.findByRole('region', { name: 'SSH' });
    const notes = card.querySelectorAll('[data-ssh-problems]');
    expect(notes).toHaveLength(1);
    expect(notes[0]!.textContent).toContain('The host CA key is missing.');
    expect(notes[0]!.textContent).toContain('Keycloak is unreachable.');
    // Above the fields.
    const sw = screen.getByRole('switch', { name: 'SSH access is on' });
    expect(notes[0]!.compareDocumentPosition(sw) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(status()).toBe('SSH access is on · certificates last 12 h by default');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('a failed read shows its words with Try again, inside the root', async () => {
    let fail = true;
    const { container } = mount({
      'GET /api/ssh/settings': () => (fail ? new Response('ssh: not available', { status: 503 }) : json(settings())),
    });
    const alert = await screen.findByRole('alert');
    expect(container.querySelector('#ssh-settings-root')!.contains(alert)).toBe(true);
    expect(alert.textContent).toContain("The SSH settings couldn't be loaded: 503 ssh: not available.");
    fail = false;
    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('region', { name: 'SSH' })).toBeTruthy();
  });

  it('while impersonating: the switch, the lifetime, Save and Discard are off; the keys and Copy work', async () => {
    const { container, sent } = mount({ 'GET /api/ssh/settings': () => json(settings({ enabled: false })) }, { impersonating: true });
    const card = await screen.findByRole('region', { name: 'SSH' });
    const sw = screen.getByRole('switch', { name: 'SSH access is off' });
    const ttl = screen.getByRole('combobox', { name: 'Default certificate lifetime' });
    await waitFor(() => expect(sw).toBeDisabled());
    expect(ttl).toBeDisabled();
    expect(sw).toHaveAccessibleDescription(expect.stringContaining(READ_ONLY_REASON));
    expect(ttl).toHaveAccessibleDescription(expect.stringContaining(READ_ONLY_REASON));
    expect(within(card).getAllByText(READ_ONLY_REASON)).toHaveLength(1);
    // Save and Discard are blocked as writes (not only for 0 changes): each points at the one reason line.
    const reason = within(card).getByText(READ_ONLY_REASON);
    expect(reason.id).not.toBe('');
    for (const b of [within(card).getByRole('button', { name: /^Save/ }), within(card).getByRole('button', { name: 'Discard' })]) {
      expect(b).toBeDisabled();
      expect(b.getAttribute('aria-disabled')).toBe('true');
      expect((b.getAttribute('aria-describedby') || '').split(' ')).toContain(reason.id);
      expect(b).toHaveAccessibleDescription(READ_ONLY_REASON);
    }
    await userEvent.click(sw);
    expect(words()).toBe('No changes');

    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const copy = screen.getByRole('button', { name: 'Copy the user CA public key 1' });
    expect(copy).not.toBeDisabled();
    await userEvent.click(copy);
    expect(writeText).toHaveBeenCalledWith(USER_CA);
    expect(writes(sent)).toEqual([]);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });
});

describe('freshText', () => {
  it('switching on, only the lifetime raised, else the generic sentence', () => {
    const off8 = { enabled: false, default_ttl_hours: 8 };
    const on8 = { enabled: true, default_ttl_hours: 8 };
    expect(freshText(off8, on8)).toBe(FRESH_TURN_ON);
    expect(freshText(off8, { enabled: true, default_ttl_hours: 12 })).toBe(FRESH_TURN_ON);
    expect(freshText(on8, { enabled: true, default_ttl_hours: 10 })).toBe(FRESH_RAISE_TTL);
    expect(freshText(on8, { enabled: false, default_ttl_hours: 10 })).toBeUndefined();
    expect(freshText(on8, { enabled: true, default_ttl_hours: 4 })).toBeUndefined();
    expect(freshText(on8, on8)).toBeUndefined();
  });
});

describe('changesText', () => {
  const on = { enabled: true, default_ttl_hours: 8 };
  const off = { enabled: false, default_ttl_hours: 8 };
  it('the switch alone in words, else the count', () => {
    expect(changesText(off, off)).toBe('No changes');
    expect(changesText(off, on)).toBe('SSH access switched on');
    expect(changesText(on, off)).toBe('SSH access switched off');
    expect(changesText(on, { ...on, default_ttl_hours: 4 })).toBe('1 change');
    expect(changesText(off, { enabled: true, default_ttl_hours: 4 })).toBe('2 changes');
  });
});
