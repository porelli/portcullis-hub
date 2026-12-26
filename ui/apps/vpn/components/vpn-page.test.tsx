import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { READ_ONLY_REASON, cancelFreshAuth } from '@portcullis/ui';
import { VPNPage, INTRO } from './vpn-page';
import { AXE, IMPERSONATED, fakePopup, makeVPNSession, renderVPN, serveVPN, writes } from '../test/fixtures';

afterEach(() => {
  cancelFreshAuth();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('<VPNPage>', () => {
  it('ids and the intro; impersonating disables every write', async () => {
    serveVPN();
    const { container, unmount } = renderVPN(<VPNPage />);
    await waitFor(() => expect(container.querySelector('#vpn-list [data-vpn-id]')).not.toBeNull());
    expect(screen.getByRole('heading', { level: 1, name: 'VPN devices' })).toBeInTheDocument();
    expect(screen.getByText('Your devices on the Portcullis VPN')).toBeInTheDocument();
    expect(container.querySelector('#vpn-intro')).toHaveTextContent(INTRO);
    expect(INTRO).toBe(
      'Connect your own devices to the Portcullis VPN. A new device needs a fresh sign-in; its private key is made in this browser and never leaves it.'
    );
    expect(container.querySelector('#vpn-add')).not.toBeNull();
    expect(container.querySelector('#vpn-status')).toHaveAttribute('role', 'status');
    expect(container.querySelector('#vpn-config')).toBeNull();
    expect((await axe(container, AXE)).violations).toEqual([]);
    unmount();
    vi.unstubAllGlobals();

    // Impersonating: Add, Rename, Renew and Remove are disabled with the
    // reason; the list still reads; no popup opens.
    const { open } = fakePopup();
    const sent = serveVPN(
      {},
      {
        session: makeVPNSession({
          impersonation: IMPERSONATED,
          fresh_auth: { available: false, why: 'impersonating' },
        }),
      }
    );
    const imp = renderVPN(<VPNPage />);
    await waitFor(() => expect(imp.container.querySelector('#vpn-list [data-vpn-id]')).not.toBeNull());
    const writesBtns = [
      ...imp.container.querySelectorAll(
        '[data-vpn-act="add"], [data-vpn-act="rename"], [data-vpn-act="renew"], [data-vpn-act="remove"]'
      ),
    ] as HTMLButtonElement[];
    expect(writesBtns.map((b) => b.getAttribute('data-vpn-act'))).toEqual([
      'add',
      'rename',
      'renew',
      'remove',
      'rename',
      'renew',
      'remove',
    ]);
    for (const b of writesBtns) {
      expect(b).toBeDisabled();
      expect(b).toHaveAttribute('title', READ_ONLY_REASON);
    }
    fireEvent.change(screen.getByLabelText('New device name'), { target: { value: 'bob-work-laptop' } });
    for (const b of writesBtns) fireEvent.click(b);
    fireEvent.keyDown(screen.getByLabelText('New device name'), { key: 'Enter' });
    expect(open).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(writes(sent)).toEqual([]);
    expect(screen.getByText('bob-tablet')).toBeInTheDocument();
  });

  it('a failed read says so, with Try again', async () => {
    let fail = true;
    serveVPN({
      'GET /vpn/api/devices': () =>
        fail
          ? new Response('the directory is unavailable', { status: 503 })
          : new Response(JSON.stringify({ devices: [], fresh_auth: null }), {
              headers: { 'Content-Type': 'application/json' },
            }),
    });
    renderVPN(<VPNPage />);
    const alert = await screen.findByRole('alert', {}, { timeout: 5000 });
    expect(alert).toHaveTextContent("Couldn't load your devices: the directory is unavailable.");
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No VPN devices yet.')).toBeInTheDocument();
    expect(screen.getByText("Adding a device isn't available right now.")).toBeInTheDocument();
  });
});
