/**
 * Plan 7b Task 7: the main domain's DNS sheet (data-domain-dns-main opens
 * it): a wide sheet, full screen below md, #dns-main-root holding the
 * read-only plan, and Close.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { stubWide } from '../../../test/test-render';
import { MainDNSSheet } from './main-dns-sheet';
import { MAIN, renderNetwork, serveNetwork } from './test-helpers';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the main DNS sheet', () => {
  it('wide on desktop, full screen on a phone, Close closes', async () => {
    stubWide(true);
    serveNetwork();
    const onOpenChange = vi.fn();
    renderNetwork(<MainDNSSheet open onOpenChange={onOpenChange} />);
    const sheet = await screen.findByRole('dialog', { name: `DNS plan of ${MAIN}` });
    expect(sheet.className).toMatch(/max-w-\[720px\]/);
    await waitFor(() => expect(sheet.querySelector('#dns-main-root [data-dns-item]')).not.toBeNull());
    // The desktop table, not the phone's cards.
    expect(sheet.querySelector('#dns-main-root table')).not.toBeNull();
    const close = screen.getAllByRole('button', { name: 'Close' }).find((b) => b.textContent === 'Close')!;
    await userEvent.click(close);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    cleanup();

    stubWide(false);
    serveNetwork();
    renderNetwork(<MainDNSSheet open onOpenChange={() => {}} />);
    const phone = await screen.findByRole('dialog', { name: `DNS plan of ${MAIN}` });
    expect(phone.className).toMatch(/h-dvh/);
    await waitFor(() => expect(phone.querySelector('#dns-main-root [data-dns-item]')).not.toBeNull());
    expect(phone.querySelector('#dns-main-root table')).toBeNull();
  });

  it('closed, it reads nothing', async () => {
    stubWide(true);
    const sent = serveNetwork();
    renderNetwork(<MainDNSSheet open={false} onOpenChange={() => {}} />);
    await new Promise((r) => setTimeout(r, 20));
    expect(sent.filter((s) => s.path === '/api/dns/main')).toEqual([]);
  });
});
