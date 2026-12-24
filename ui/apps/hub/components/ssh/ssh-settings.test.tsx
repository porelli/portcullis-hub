/**
 * Plan 6 Task 11: <SSHSettingsForm> (web/ssh.js renderSettings()): the
 * switch (data-ssh-enabled), the 1–12 h lifetime, Save through
 * useFreshRetry() (a fresh_auth_required answer offers <FreshNote>, whose
 * click opens the popup and sends again with the proof), the CA facts and
 * the CA public keys with Copy.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { SSHSettingsView } from '@portcullis/api';
import { cancelFreshAuth } from '@portcullis/ui';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { json } from '../../../../packages/ui/test/session-fixture';
import { SSHSettingsForm } from './ssh-settings';
import { fakePopup, renderSSH, serveSSH, writes } from './test-helpers';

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
const HOST_CA = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHostCA portcullis-host-ca';

function settings(over: Partial<SSHSettingsView> = {}): SSHSettingsView {
  return {
    enabled: false,
    default_ttl_hours: 8,
    user_cas: [USER_CA],
    host_cas: [HOST_CA],
    user_ca_fp: 'SHA256:UserCAfingerprint0000000000000000000000000',
    host_ca_fp: 'SHA256:HostCAfingerprint0000000000000000000000000',
    problems: [],
    cli_client_ready: false,
    ...over,
  };
}

const FRESH = () =>
  new Response('A fresh sign-in is required.', {
    status: 403,
    headers: { 'Content-Type': 'text/plain', 'X-Portcullis-Error-Kind': 'fresh_auth_required' },
  });

describe('<SSHSettingsForm>', () => {
  it('switch, lifetime and fresh retry on save', async () => {
    const { open, answer } = fakePopup();
    let view = settings();
    const sent = serveSSH({
      'GET /api/ssh/settings': () => json(view),
      'PUT /api/ssh/settings': async (req) => {
        const b = await req.clone().json();
        if (!b.code) return FRESH();
        view = settings({ enabled: b.enabled, default_ttl_hours: b.default_ttl_hours, cli_client_ready: true });
        return json(view);
      },
    });
    // axe on the container: the form has no landmark of its own (Plan 7's section frame does).
    const { container } = renderSSH(<SSHSettingsForm />);
    const sw = await screen.findByRole('switch', { name: 'SSH access is on' });
    expect(sw.hasAttribute('data-ssh-enabled')).toBe(true);
    expect((sw as HTMLInputElement).checked).toBe(false);
    const ttl = screen.getByRole('combobox', { name: 'Default certificate lifetime' }) as HTMLSelectElement;
    expect(Array.from(ttl.options).map((o) => o.textContent)).toEqual(
      Array.from({ length: 12 }, (_, i) => `${i + 1} h`)
    );
    expect(ttl.value).toBe('8');

    // The facts and the keys, as text with Copy.
    const facts = container.querySelector('dl')!;
    expect(facts.textContent).toContain('User CA');
    expect(within(facts).getByText('SHA256:UserCAfingerprint0000000000000000000000000').tagName).toBe('CODE');
    expect(within(facts).getByText('SHA256:HostCAfingerprint0000000000000000000000000').tagName).toBe('CODE');
    expect(facts.textContent).toContain('CLI sign-in client');
    expect(facts.textContent).toContain('not ready');
    expect(screen.getByRole('heading', { name: 'User CA public keys (for TrustedUserCAKeys)' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Host CA public keys (for @cert-authority)' })).toBeTruthy();
    expect(screen.getByText(USER_CA).tagName).toBe('CODE');
    expect(screen.getByText(HOST_CA).tagName).toBe('CODE');
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await userEvent.click(screen.getByRole('button', { name: 'Copy the user CA public key 1' }));
    expect(writeText).toHaveBeenCalledWith(USER_CA);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // Switch on and raise the lifetime: the first Save goes out without a proof.
    await userEvent.click(sw);
    await userEvent.selectOptions(ttl, '10');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    const note = await waitFor(() => {
      const n = container.querySelector<HTMLElement>('[data-ssh-fresh]');
      if (!n) throw new Error('no note');
      return n;
    });
    expect(note.textContent).toContain('This change needs a fresh sign-in.');
    expect(open).not.toHaveBeenCalled();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // The retry opens the popup inside the click, then sends with the proof.
    fireEvent.click(within(note).getByRole('button', { name: 'Confirm with a fresh sign-in' }));
    expect(open).toHaveBeenCalledTimes(1);
    await answer('proof-settings');
    expect((await screen.findByText('Saved.')).getAttribute('role')).toBe('status');
    const w = writes(sent);
    expect(w).toHaveLength(2);
    expect(w[0]!.body).toEqual({ enabled: true, default_ttl_hours: 10 });
    expect(w[1]!.body).toMatchObject({ enabled: true, default_ttl_hours: 10, code: 'proof-settings' });
    await waitFor(() => expect(container.querySelector('[data-ssh-fresh]')).toBeNull());
    await waitFor(() => expect(container.querySelector('dl')!.textContent).toContain('ready'));
    expect(container.querySelector('dl')!.textContent).not.toContain('not ready');
    expect((screen.getByRole('switch', { name: 'SSH access is on' }) as HTMLInputElement).checked).toBe(true);
  });

  it('a save that needs no fresh sign-in; a refusal shows inline', async () => {
    let fail = false;
    const sent = serveSSH({
      'GET /api/ssh/settings': () => json(settings({ enabled: true, default_ttl_hours: 8 })),
      'PUT /api/ssh/settings': async (req) =>
        fail ? new Response('ssh: store down', { status: 500 }) : json(settings(await req.clone().json())),
    });
    renderSSH(<SSHSettingsForm />);
    const ttl = (await screen.findByRole('combobox', { name: 'Default certificate lifetime' })) as HTMLSelectElement;
    await userEvent.selectOptions(ttl, '4');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved.')).toBeTruthy();
    expect(writes(sent)[0]!.body).toEqual({ enabled: true, default_ttl_hours: 4 });

    fail = true;
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect((await screen.findByRole('alert')).textContent).toContain('ssh: store down');
  });

  it('a read refusal shows its text', async () => {
    serveSSH({ 'GET /api/ssh/settings': () => new Response('ssh: not available', { status: 503 }) });
    renderSSH(<SSHSettingsForm />);
    expect((await screen.findByRole('alert')).textContent).toContain('ssh: not available');
  });
});
