/**
 * A refused reload (a second lost session within the loop guard's window) is
 * an error state with the reason, never an endless skeleton. A file of its
 * own: the client's refusal is final for the page (the module's state).
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithSession } from '../../test/session-fixture';

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('SessionProvider after a refused reload', () => {
  it('shows the reason, and Retry reloads from the click', async () => {
    const reload = vi.fn();
    vi.stubGlobal('location', { href: location.href, origin: location.origin, reload });
    sessionStorage.setItem('pc-session-lost-reload', String(Date.now()));
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<html>sign in</html>', { headers: { 'Content-Type': 'text/html' } }))
    );
    renderWithSession(<p>children</p>);
    expect(await screen.findByRole('alert')).toHaveTextContent(/reloading didn.t help/);
    expect(reload).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(reload).toHaveBeenCalledOnce();
  });
});
