import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { cancelFreshAuth } from '@portcullis/ui';
import { VPNPage } from './vpn-page';
import { AXE, CFG, PRIV, PUB, fakePopup, fakeX25519, json, renderVPN, serveVPN, writes } from '../test/fixtures';

afterEach(() => {
  cancelFreshAuth();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function row(id: string) {
  await waitFor(() => expect(document.querySelector(`[data-vpn-id="${id}"]`)).not.toBeNull());
  return document.querySelector(`[data-vpn-id="${id}"]`) as HTMLElement;
}

describe('Remove and Renew', () => {
  it('remove asks with Cancel focused', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm');
    let refuse = false;
    const sent = serveVPN({
      'DELETE /vpn/api/devices/d2': () =>
        refuse ? new Response('busy', { status: 409 }) : new Response(null, { status: 204 }),
    });
    renderVPN(<VPNPage />);
    const r = await row('d2');

    // The old confirm's question: Cancel sends nothing.
    fireEvent.click(within(r).getByRole('button', { name: 'Remove bob-laptop…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove bob-laptop?' });
    expect(dialog).toHaveTextContent("It can't connect any more. To use it again, add it as a new device.");
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    expect((await axe(dialog, AXE)).violations).toEqual([]);
    fireEvent.click(cancel);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(sent)).toEqual([]);

    // Remove: DELETE /vpn/api/devices/d2.
    fireEvent.click(within(r).getByRole('button', { name: 'Remove bob-laptop…' }));
    const again = await screen.findByRole('dialog', { name: 'Remove bob-laptop?' });
    const remove = within(again).getByRole('button', { name: 'Remove' });
    expect(remove.className).toMatch(/danger/);
    fireEvent.click(remove);
    await waitFor(() =>
      expect(writes(sent)).toEqual([expect.objectContaining({ method: 'DELETE', path: '/vpn/api/devices/d2' })])
    );

    // A refusal shows on the row.
    refuse = true;
    fireEvent.click(within(await row('d2')).getByRole('button', { name: 'Remove bob-laptop…' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove' }));
    await waitFor(() =>
      expect(within(document.querySelector('[data-vpn-id="d2"]') as HTMLElement).getByRole('alert')).toHaveTextContent(
        'busy'
      )
    );
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  it('renew asks first, then the popup from the Renew click, then the four-key body', async () => {
    const { open, answer } = fakePopup();
    const gen = fakeX25519();
    const sent = serveVPN({ 'POST /vpn/api/devices/d1/renew': () => json(CFG) });
    renderVPN(<VPNPage />);
    const r = await row('d1');

    // Renew asks first: no popup, no key yet.
    fireEvent.click(within(r).getByRole('button', { name: 'Renew bob-phone' }));
    const dialog = await screen.findByRole('dialog', { name: 'Renew bob-phone?' });
    expect(dialog).toHaveTextContent(
      'This makes a new key in this browser and shows a new configuration once. The old configuration stops working; import the new one on the phone.'
    );
    expect(dialog).toHaveTextContent('A fresh sign-in follows.');
    await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' })));
    expect(open).not.toHaveBeenCalled();
    expect(gen).not.toHaveBeenCalled();

    // The popup opens inside the Renew click.
    let during = 0;
    act(() => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Renew' }));
      during = open.mock.calls.length;
    });
    expect(during).toBe(1);
    await answer('code-r');

    // Then the key, and only its public half posted: exactly four keys.
    await waitFor(() => expect(document.querySelector('#vpn-config')).not.toBeNull());
    const posts = writes(sent);
    expect(posts).toHaveLength(1);
    expect(posts[0]!.path).toBe('/vpn/api/devices/d1/renew');
    expect(Object.keys(posts[0]!.body!).sort()).toEqual(['code', 'code_verifier', 'nonce', 'public_key']);
    expect(posts[0]!.body).toMatchObject({ public_key: PUB, code: 'code-r' });
    for (const s of sent) expect(JSON.stringify(s)).not.toContain(PRIV);
    expect(document.querySelector('[data-vpn-conf]')!.textContent).toContain('PrivateKey = ' + PRIV);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('renew: a refusal stays in the dialog; a cancelled sign-in shows nothing', async () => {
    const { answer } = fakePopup();
    fakeX25519();
    serveVPN({ 'POST /vpn/api/devices/d1/renew': () => new Response('the device is not yours', { status: 404 }) });
    renderVPN(<VPNPage />);
    fireEvent.click(within(await row('d1')).getByRole('button', { name: 'Renew bob-phone' }));
    let dialog = await screen.findByRole('dialog', { name: 'Renew bob-phone?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Renew' }));
    await answer();
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('the device is not yours');
    expect(document.querySelector('#vpn-config')).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    fireEvent.click(within(await row('d1')).getByRole('button', { name: 'Renew bob-phone' }));
    dialog = await screen.findByRole('dialog', { name: 'Renew bob-phone?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Renew' }));
    act(() => cancelFreshAuth());
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Renew' })).not.toBeDisabled());
    expect(within(dialog).queryByRole('alert')).toBeNull();
  });
});
