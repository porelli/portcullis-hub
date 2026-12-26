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
  const open = vi.spyOn(window, 'open').mockImplementation(() => popup as unknown as Window);
  /** Wait until the popup was sent to Keycloak, then post its callback (a code). */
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
