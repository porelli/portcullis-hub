import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { ApiError } from '@portcullis/api';
import { cancelFreshAuth, READ_ONLY_REASON } from '@portcullis/ui';
import { FreshNote } from './fresh-note';
import { useFreshRetry, type FreshRetryResult } from '../../lib/access/fresh';
import { AXE_RULES } from '../../test/test-render';
import { IMPERSONATING, json, makeSession, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';

const FA = {
  authorize_url: 'https://sso.example.test/realms/portcullis/protocol/openid-connect/auth',
  client_id: 'hub-fresh-auth',
  redirect_uri: 'https://hub.example.test/',
};
const REASON = "switching host certificates off changes what people's machines trust.";

let open: ReturnType<typeof vi.spyOn>;
let popup: { closed: boolean; close: () => void; location: { href: string } } | null;

beforeEach(() => {
  popup = null;
  open = vi.spyOn(window, 'open').mockImplementation(() => popup as unknown as Window);
});
afterEach(() => {
  cancelFreshAuth();
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** A save that needs a fresh sign-in, then the note with useFreshRetry's retry. */
function Harness({ reason }: { reason?: string }) {
  const freshRetry = useFreshRetry();
  const [r, setR] = React.useState<FreshRetryResult<string> | null>(null);
  const [saved, setSaved] = React.useState(false);
  React.useEffect(() => {
    void freshRetry(async (p) => {
      if (!p) throw new ApiError('A fresh sign-in is required.', 403, 'fresh_auth_required');
      return 'ok';
    }).then(setR);
  }, [freshRetry]);
  if (saved) return <p>Saved.</p>;
  if (!r || r.ok) return null;
  return <FreshNote reason={reason} retry={(o) => r.retry(o).then(() => setSaved(true))} />;
}

function mount(reason?: string, session = makeSession({ fresh_auth: FA })) {
  mockApi({ 'GET /api/session': () => json(session) });
  return renderWithSession(<Harness reason={reason} />);
}

const note = () => document.querySelector<HTMLElement>('[data-ssh-fresh]');

describe('<FreshNote>', () => {
  it('note, button and inline failure', async () => {
    const { container } = mount();
    const btn = await screen.findByRole('button', { name: 'Confirm with a fresh sign-in' });
    expect(note()).not.toBeNull();
    expect(note()!.textContent).toContain('This change needs a fresh sign-in.');
    expect(screen.queryByRole('alert')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // window.open answers null: the browser blocked the popup.
    fireEvent.click(btn);
    expect(open).toHaveBeenCalledTimes(1);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Allow pop-ups for this page: the fresh sign-in opens in a small window.');
    expect(alert.closest('[data-ssh-fresh]')).not.toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it("carries the sheet's reason", async () => {
    mount(REASON);
    await screen.findByRole('button', { name: 'Confirm with a fresh sign-in' });
    expect(note()!.textContent).toContain(`This change needs a fresh sign-in: ${REASON}`);
  });

  it("shows Plan 1's status while the popup runs; a cancel shows nothing", async () => {
    popup = { closed: false, close: () => undefined, location: { href: '' } };
    mount();
    const btn = await screen.findByRole('button', { name: 'Confirm with a fresh sign-in' });
    fireEvent.click(btn);
    expect(open).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Sign in again in the sign-in window to continue…')).toBeTruthy();
    expect(btn).toBeDisabled();
    cancelFreshAuth();
    await waitFor(() => expect(screen.queryByText('Sign in again in the sign-in window to continue…')).toBeNull());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(btn).not.toBeDisabled();
  });

  it('a refusal after the sign-in shows its text inline', async () => {
    mockApi({ 'GET /api/session': () => json(makeSession({ fresh_auth: FA })) });
    renderWithSession(
      <FreshNote retry={() => Promise.reject(new ApiError("That group doesn't exist.", 400))} />
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm with a fresh sign-in' }));
    expect((await screen.findByRole('alert')).textContent).toBe("That group doesn't exist.");
  });

  it('is read-only while impersonating', async () => {
    mount(undefined, makeSession({ fresh_auth: FA, impersonation: IMPERSONATING }));
    const btn = await screen.findByRole('button', { name: 'Confirm with a fresh sign-in' });
    expect(btn).toBeDisabled();
    expect(note()!.textContent).toContain(READ_ONLY_REASON);
  });
});
