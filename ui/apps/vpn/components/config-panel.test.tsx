import * as React from 'react';
import { describe, it, expect, vi, afterEach, onTestFinished } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { Toaster } from '@portcullis/ui';
import { ConfigPanel } from './config-panel';
import { AXE, CFG, PRIV } from '../test/fixtures';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** The page's part: the secret in state, the panel only while it is set. */
function Page() {
  const [secret, setSecret] = React.useState<string | null>(PRIV);
  return (
    <>
      {secret ? (
        <ConfigPanel name="bob-work-laptop" cfg={CFG} privateKey={secret} onDone={() => setSecret(null)} />
      ) : null}
      <p>after</p>
      <Toaster />
    </>
  );
}

describe('<ConfigPanel>', () => {
  it('once: QR, text, Copy, Download; Done, Esc and pagehide drop it', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const created: string[] = [];
    const revoked: string[] = [];
    // jsdom has no blob URLs: stand-ins, put back at the end.
    const orig = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    onTestFinished(() => {
      Object.assign(URL, { createObjectURL: orig.create, revokeObjectURL: orig.revoke });
    });
    Object.assign(URL, {
      createObjectURL: vi.fn(() => {
        created.push('blob:x');
        return 'blob:x';
      }),
      revokeObjectURL: vi.fn((u: string) => revoked.push(u)),
    });
    const clicks: { href: string; download: string }[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicks.push({ href: this.href, download: this.download });
    });

    const { container } = render(<Page />);
    const panel = container.querySelector('#vpn-config')!;
    expect(panel).toHaveAttribute('role', 'region');
    expect(panel).toHaveAttribute('aria-label', 'One-time configuration');
    expect(panel).toHaveTextContent(
      'bob-work-laptop: import this configuration into WireGuard now. It is shown only once.'
    );
    // The QR: an svg of rects (no markup from the encoder), with a white quiet zone.
    const qr = panel.querySelector('[data-vpn-qr] svg[role="img"]')!;
    expect(qr).toHaveAttribute('aria-label', 'QR code of the configuration');
    expect(qr.querySelectorAll('g rect').length).toBeGreaterThan(100);
    expect(qr.querySelector(':scope > rect')).toHaveAttribute('fill', '#fff');
    // The text, as text.
    const conf = panel.querySelector('[data-vpn-conf]')!;
    expect(conf.textContent).toContain('PrivateKey = ' + PRIV + '\n');
    expect(conf.textContent).toContain('Endpoint = portcullis.example.com:51820\n');
    expect((await axe(container, AXE)).violations).toEqual([]);

    // Copy: the config text, then "Copied.".
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(screen.getByRole('button', { name: 'Copy' })).toHaveAttribute('data-act', 'copy-secret');
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining('PrivateKey = ' + PRIV)));
    expect(await screen.findByText('Copied.')).toBeInTheDocument();

    // Download: one click of a download link named after the device, its URL revoked at once.
    fireEvent.click(screen.getByRole('button', { name: 'Download .conf' }));
    expect(clicks).toEqual([{ href: 'blob:x', download: 'bob-work-laptop.conf' }]);
    expect(revoked).toEqual(['blob:x']);

    // Done: the panel goes, and no node holds the key.
    fireEvent.click(screen.getByRole('button', { name: 'Done: I saved it' }));
    expect(container.querySelector('#vpn-config')).toBeNull();
    expect(document.body.textContent).not.toContain(PRIV);
  });

  it('Esc from inside the panel drops it', () => {
    const { container } = render(<Page />);
    const panel = container.querySelector('#vpn-config') as HTMLElement;
    expect(document.activeElement).toBe(panel);
    fireEvent.keyDown(panel, { key: 'Escape' });
    expect(container.querySelector('#vpn-config')).toBeNull();
    expect(document.body.textContent).not.toContain(PRIV);
  });

  it('pagehide drops it', () => {
    const { container } = render(<Page />);
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(container.querySelector('#vpn-config')).toBeNull();
    expect(document.body.textContent).not.toContain(PRIV);
  });

  it('unmount calls onDone', async () => {
    const onDone = vi.fn();
    const r = render(<ConfigPanel name="x" cfg={CFG} privateKey={PRIV} onDone={onDone} />);
    r.unmount();
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
  });
});
