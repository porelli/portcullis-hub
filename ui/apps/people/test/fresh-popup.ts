/**
 * A fake fresh sign-in popup for the people tests: window.open returns it,
 * the opener sends it to Keycloak (its location.href), and answer() posts
 * the callback with that URL's state, as the real popup would.
 */
import { vi, expect } from 'vitest';
import { waitFor } from '@testing-library/react';

export type FakePopup = { closed: boolean; close: () => void; location: { href: string } };

export function fakePopup() {
  const popup: FakePopup = {
    closed: false,
    close: () => {
      popup.closed = true;
    },
    location: { href: '' },
  };
  // Every open starts with no URL: the opener sends the window to Keycloak
  // only after an await (the PKCE challenge's digest), so a reused popup
  // must not keep the last flow's URL, or answer() would post that flow's
  // stale state (ignored) when the digest is slow.
  const open = vi.spyOn(window, 'open').mockImplementation(() => {
    popup.location.href = '';
    return popup as unknown as Window;
  });
  /** Wait until the popup was sent to Keycloak for this flow, then post its callback (a code). */
  const answer = async (code = 'the-code') => {
    await waitFor(() => expect(popup.location.href).not.toBe(''));
    const state = new URL(popup.location.href).searchParams.get('state') || '';
    const ev = new MessageEvent('message', {
      data: { type: 'portcullis-fresh-auth', code, state, error: '', kc_action_status: '' },
      origin: location.origin,
    });
    Object.defineProperty(ev, 'source', { value: popup });
    window.dispatchEvent(ev);
  };
  return { popup, open, answer };
}
