/**
 * Plan 9f Task 4: the file-share password, shown once (web/myapps.js
 * showPassword; Review Focus 1): Copy and its words, and nothing kept
 * after "I've saved it", Esc, pagehide or a reload of the cards: no DOM
 * node, no query cache entry and no storage holds it.
 */
import * as React from 'react';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { newQueryClient } from '../../../../packages/ui/test/session-fixture';
import { MyAppsPage } from './my-apps-page';
import { PasswordDialog } from './password-dialog';
import { AXE_RULES, FRESH, app, cred, json, popupHarness, renderPeople, serve, shown, view } from './test-fixtures';

const PW = 'kX4m-9pQr-Tz2w-Hv8n';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-22T12:00:00Z'));
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** The dialog over a holder that drops the password on close, as CredRow does. */
function Holder({ onClose }: { onClose?: () => void }) {
  const [pw, setPw] = React.useState<string | null>(PW);
  return pw === null ? (
    <p>closed</p>
  ) : (
    <PasswordDialog
      name="Time Machine"
      password={pw}
      onClose={() => {
        setPw(null);
        onClose?.();
      }}
    />
  );
}

const kept = () => document.body.innerHTML.includes(PW);

describe('<PasswordDialog>', () => {
  it("shown once, Copy, and nothing kept after I've saved it, Esc, pagehide or a reload", async () => {
    serve({});
    // Copy: the clipboard's answer in words.
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const onClose = vi.fn();
    const { container, unmount } = renderPeople(<Holder onClose={onClose} />);
    const dlg = await screen.findByRole('dialog');
    expect(dlg.textContent).toContain('Your file-share password for Time Machine');
    expect(dlg.querySelector('svg')).toBeTruthy();
    expect(dlg.querySelector('[data-ma-pw]')!.textContent).toBe(PW);
    expect(dlg.textContent).toContain(
      "This is the only time it is shown. Save it in your Mac's Keychain when Time Machine asks. It works only for Time Machine on this server."
    );
    const status = dlg.querySelector('[data-ma-pw-status]')!;
    expect(status.getAttribute('role')).toBe('status');
    fireEvent.click(dlg.querySelector('[data-ma-pw-act="copy"]')!);
    expect(writeText).toHaveBeenCalledWith(PW);
    await waitFor(() => expect(status.textContent).toBe('Copied.'));
    writeText.mockImplementationOnce(() => Promise.reject(new Error('denied')));
    fireEvent.click(dlg.querySelector('[data-ma-pw-act="copy"]')!);
    await waitFor(() => expect(status.textContent).toBe('Copy failed: select the password and copy it.'));
    vi.stubGlobal('navigator', { ...navigator, clipboard: undefined });
    fireEvent.click(dlg.querySelector('[data-ma-pw-act="copy"]')!);
    await waitFor(() => expect(status.textContent).toBe("Copy isn't available here: select the password and copy it."));
    expect((await axe(document.body, AXE_RULES)).violations).toEqual([]);

    // An outside click doesn't close it.
    fireEvent.pointerDown(document.body);
    expect(screen.getByRole('dialog')).toBeTruthy();

    // I've saved it.
    const done = dlg.querySelector<HTMLButtonElement>('[data-ma-pw-act="done"]')!;
    expect(done.textContent).toBe("I've saved it");
    fireEvent.click(done);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(kept()).toBe(false);
    expect(container.textContent).toBe('closed');
    unmount();

    // Esc.
    renderPeople(<Holder />);
    await screen.findByRole('dialog');
    fireEvent.keyDown(document.activeElement || document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(kept()).toBe(false);
    cleanup();

    // pagehide.
    renderPeople(<Holder />);
    await screen.findByRole('dialog');
    window.dispatchEvent(new Event('pagehide'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(kept()).toBe(false);
    cleanup();

    // Nothing in storage at any point.
    expect(JSON.stringify({ ...localStorage })).not.toContain(PW);
    expect(JSON.stringify({ ...sessionStorage })).not.toContain(PW);
  });

  it('a reload of the cards drops it; the cache never holds it', async () => {
    let status: 'none' | 'active' = 'none';
    serve({
      'GET /api/me/apps': () =>
        json(
          view({
            apps: [app({ id: 'tm', name: 'Time Machine', credentials: [cred({ status, since: undefined })] })],
            fresh_auth: FRESH,
          })
        ),
      'POST /api/me/apps/tm/credentials/smb_password': () => {
        status = 'active';
        return json({ password: PW, credential: { status: 'active', since: '2026-12-22T12:00:00Z' } });
      },
    });
    const h = popupHarness();
    const client = newQueryClient();
    const { container } = renderPeople(<MyAppsPage />, client);
    fireEvent.click((await shown(container, '[data-ma-act="cred-create"]')) as HTMLButtonElement);
    await h.prove();
    await waitFor(() => expect(document.querySelector('[data-ma-pw]')?.textContent).toBe(PW));
    // Neither the reads nor the mutation keep the password.
    const cached = JSON.stringify([
      client
        .getQueryCache()
        .getAll()
        .map((q) => q.state.data),
      client
        .getMutationCache()
        .getAll()
        .map((m) => m.state.data),
    ]);
    expect(cached).not.toContain(PW);
    expect(cached).not.toContain('"password"');

    // Refresh: the newer read drops it.
    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-ma-act="reload"]')!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(kept()).toBe(false);
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain(PW);
  });
});
