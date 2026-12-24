/**
 * Plan 6 Task 9: <SignHostKeySheet> (was the form at the bottom of
 * ssh.js renderCerts() and fresh('host-key')): Sign the key opens the
 * sign-in popup inside the click, then POSTs with the proof; the answer
 * replaces the form with the certificate and the sshd line, each with Copy.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { cancelFreshAuth } from '@portcullis/ui';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { json } from '../../../../packages/ui/test/session-fixture';
import { EMPTY_PARAMS } from '../access/slots';
import { SignHostKeySheet } from './sign-host-key-sheet';
import { fakePopup, freezeDate, renderSSH, serveSSH, writes } from './test-helpers';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/access',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

const CERT = 'ssh-ed25519-cert-v01@openssh.com AAAAIHNzaC1lZDI1NTE5LWNlcnQtdjAxQG9wZW5zc2guY29tAAAAIL3 nas';
const PUB = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGb3cx9 root@nas';

beforeEach(() => {
  freezeDate();
  stubWide(true);
});
afterEach(() => {
  cancelFreshAuth();
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function Harness({ onOpenChange }: { onOpenChange?: (o: boolean) => void }) {
  const [open, setOpen] = React.useState(true);
  return (
    <SignHostKeySheet
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        onOpenChange?.(o);
      }}
      params={EMPTY_PARAMS}
      go={() => {}}
    />
  );
}

describe('<SignHostKeySheet>', () => {
  it('fresh in the click; the certificate with Copy', async () => {
    const { open, answer } = fakePopup();
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const sent = serveSSH({
      'POST /api/ssh/host-certificates': () => json({ certificate: CERT, valid_before: '2027-03-21T10:00:00Z' }),
    });
    const onOpenChange = vi.fn();
    const { baseElement } = renderSSH(<Harness onOpenChange={onOpenChange} />);
    const sheet = await screen.findByRole('dialog', { name: 'Sign a host key' });
    expect(sheet.textContent).toContain("For an unmanaged host, so people's known_hosts trust it");
    expect(sheet.textContent).toContain("The host's /etc/ssh/ssh_host_ed25519_key.pub.");
    expect(sheet.textContent).toContain('Signing a host key needs a fresh sign-in.');
    const hg = within(sheet).getByLabelText('Host group') as HTMLSelectElement;
    await waitFor(() => expect(Array.from(hg.options).map((o) => o.value)).toEqual(['web', 'db', 'lab']));
    const sign = within(sheet).getByRole('button', { name: 'Sign the key' }) as HTMLButtonElement;
    expect(sign.disabled).toBe(true);
    await userEvent.selectOptions(hg, 'lab');
    await userEvent.type(within(sheet).getByLabelText('Public key'), PUB);
    await userEvent.type(within(sheet).getByLabelText('Names'), 'nas.lan, 192.0.2.20');
    expect(sign.disabled).toBe(false);
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);

    fireEvent.click(sign);
    // The popup opened inside the click, before any request.
    expect(open).toHaveBeenCalledTimes(1);
    expect(writes(sent)).toEqual([]);
    await answer('proof-hk');
    await within(sheet).findByText('Signed. Valid until 21 Mar 2027.');
    const w = writes(sent);
    expect(w).toHaveLength(1);
    expect(w[0]!.path).toBe('/api/ssh/host-certificates');
    expect(w[0]!.body).toMatchObject({ host_group: 'lab', public_key: PUB, names: ['nas.lan', '192.0.2.20'], code: 'proof-hk' });
    expect(w[0]!.body).toHaveProperty('code_verifier');
    expect(w[0]!.body).toHaveProperty('nonce');

    // The form is gone; the sshd line and the certificate, each with Copy.
    expect(within(sheet).queryByLabelText('Public key')).toBeNull();
    expect(sheet.textContent).toContain('Save it as /etc/ssh/ssh_host_ed25519_key-cert.pub and add to sshd_config:');
    expect(within(sheet).getByText('HostCertificate /etc/ssh/ssh_host_ed25519_key-cert.pub')).toBeTruthy();
    const area = within(sheet).getByLabelText('Certificate') as HTMLTextAreaElement;
    expect(area.readOnly).toBe(true);
    expect(area.value).toBe(CERT);
    await userEvent.click(within(sheet).getByRole('button', { name: 'Copy the sshd_config line' }));
    expect(writeText).toHaveBeenLastCalledWith('HostCertificate /etc/ssh/ssh_host_ed25519_key-cert.pub');
    await userEvent.click(within(sheet).getByRole('button', { name: 'Copy the certificate' }));
    expect(writeText).toHaveBeenLastCalledWith(CERT);
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);
    await userEvent.click(within(sheet).getByRole('button', { name: 'Done' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('enter in Names submits: the popup opens in that event; a cancelled sign-in shows nothing', async () => {
    const { open } = fakePopup();
    const sent = serveSSH({ 'POST /api/ssh/host-certificates': () => json({ certificate: CERT, valid_before: '2027-03-21T10:00:00Z' }) });
    renderSSH(<Harness />);
    const sheet = await screen.findByRole('dialog', { name: 'Sign a host key' });
    await waitFor(() => expect((within(sheet).getByLabelText('Host group') as HTMLSelectElement).options).toHaveLength(3));
    await userEvent.type(within(sheet).getByLabelText('Public key'), PUB);
    const names = within(sheet).getByLabelText('Names');
    await userEvent.type(names, 'nas.lan');
    expect(open).not.toHaveBeenCalled();
    await userEvent.type(names, '{Enter}');
    expect(open).toHaveBeenCalledTimes(1);
    cancelFreshAuth();
    const sign = within(sheet).getByRole('button', { name: 'Sign the key' }) as HTMLButtonElement;
    await waitFor(() => expect(sign.disabled).toBe(false));
    expect(within(sheet).queryByRole('alert')).toBeNull();
    expect(writes(sent)).toEqual([]);
    expect(within(sheet).getByLabelText('Public key')).toBeTruthy();
  });

  it('a refusal stays in the sheet', async () => {
    const { answer } = fakePopup();
    serveSSH({ 'POST /api/ssh/host-certificates': () => new Response('ssh: not a public key', { status: 400 }) });
    renderSSH(<Harness />);
    const sheet = await screen.findByRole('dialog', { name: 'Sign a host key' });
    await waitFor(() => expect((within(sheet).getByLabelText('Host group') as HTMLSelectElement).options).toHaveLength(3));
    await userEvent.type(within(sheet).getByLabelText('Public key'), 'nope');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Sign the key' }));
    await answer();
    expect((await within(sheet).findByRole('alert')).textContent).toContain('ssh: not a public key');
    expect(within(sheet).getByLabelText('Public key')).toBeTruthy();
  });
});
