/**
 * Plan 7.0 Task 5: a Settings card's footer (mockup notes, choice 3): the
 * change count, Discard and Save, the fresh-sign-in lock icon (Review
 * Focus 4), inline refusals and the stale note.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '@portcullis/api';
import { cancelFreshAuth, READ_ONLY_REASON, SessionProvider } from '@portcullis/ui';
import { CardFooter } from './card-footer';
import { SettingsCard } from './settings-card';
import { useCardDraft } from '../../lib/hub-settings/draft';
import { refusalOf, shownRefusal, type Refusal } from '../../lib/hub-settings/refusal';
import { useFreshThen } from '../../lib/access/fresh';
import { AXE_RULES, linkHref } from '../../test/test-render';
import { IMPERSONATING, json, makeSession, mockApi, newQueryClient } from '../../../../packages/ui/test/session-fixture';

const FA = {
  authorize_url: 'https://sso.example.test/realms/portcullis/protocol/openid-connect/auth',
  client_id: 'hub-fresh-auth',
  redirect_uri: 'https://hub.example.test/',
};

let open: ReturnType<typeof vi.spyOn>;
let popup: { closed: boolean; close: () => void; location: { href: string } } | null;

beforeEach(() => {
  popup = { closed: false, close: () => undefined, location: { href: '' } };
  open = vi.spyOn(window, 'open').mockImplementation(() => popup as unknown as Window);
});
afterEach(() => {
  cancelFreshAuth();
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/**
 * Renders ui below the real session (kept across rerender) and waits for
 * the session: SessionProvider renders its children once loaded.
 */
async function mount(ui: React.ReactElement, session = makeSession({ fresh_auth: FA })) {
  mockApi({ 'GET /api/session': () => json(session) });
  const client = newQueryClient();
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>
      <SessionProvider>
        <div data-testid="ready">{children}</div>
      </SessionProvider>
    </QueryClientProvider>
  );
  const r = render(ui, { wrapper });
  await screen.findByTestId('ready');
  return r;
}

const noop = () => undefined;
const words = () => document.querySelector('[data-card-changes]')!;
const save = () => screen.getByRole('button', { name: /^Save/ });
const discard = () => screen.getByRole('button', { name: 'Discard' });

type Limits = { lifetime: number; idle: number };
const SERVER: Limits = { lifetime: 12, idle: 30 };

/** A card whose Save always needs a fresh sign-in (useFreshThen in the click). */
function FreshCard({ send }: { send: (p: unknown) => Promise<Limits> }) {
  const card = useCardDraft(SERVER, { guardKey: 'settings:limits', guardName: 'Sign-in limits' });
  const then = useFreshThen();
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<Refusal | null>(null);
  const onSave = () => {
    setError(null);
    setSaving(true);
    then((p) => send(p)).then(
      (v) => {
        setSaving(false);
        card.saved(v);
      },
      (err: unknown) => {
        setSaving(false);
        // A cancelled sign-in: null, nothing to show.
        setError(shownRefusal(err));
      }
    );
  };
  return (
    <SettingsCard
      id="limits"
      title="Sign-in limits"
      footer={
        <CardFooter changes={card.changes} onSave={onSave} onDiscard={card.discard} saving={saving} fresh error={error} />
      }
    >
      <button type="button" onClick={() => card.set({ lifetime: 6, idle: 5 })}>
        Edit
      </button>
    </SettingsCard>
  );
}

describe('<CardFooter>', () => {
  it('buttons off at no changes; on with 2 changes', async () => {
    const onSave = vi.fn();
    const onDiscard = vi.fn();
    const { container, rerender } = await mount(<CardFooter changes={0} onSave={onSave} onDiscard={onDiscard} />);
    await waitFor(() => expect(save()).toBeDisabled());
    expect(words().textContent).toBe('No changes');
    expect(words().querySelector('svg')).toBeNull();
    expect(discard()).toBeDisabled();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    rerender(<CardFooter changes={2} onSave={onSave} onDiscard={onDiscard} saveLabel="Save limits" extra={<span>Extra</span>} />);
    expect(words().textContent).toBe('2 changes');
    expect(words().querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByRole('button', { name: 'Save limits' })).not.toBeDisabled();
    expect(discard()).not.toBeDisabled();
    expect(screen.getByText('Extra')).toBeTruthy();
    fireEvent.click(discard());
    expect(onDiscard).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Save limits' }));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // While saving both are off (aria-disabled, clicks ignored, focus kept);
    // a card's own words replace the count.
    save().focus();
    rerender(<CardFooter changes={2} onSave={onSave} onDiscard={onDiscard} saving words="SSH access switched on" />);
    for (const b of [save(), discard()]) {
      expect(b.getAttribute('aria-disabled')).toBe('true');
      expect(b).not.toBeDisabled();
    }
    expect(document.activeElement).toBe(save());
    fireEvent.click(save());
    fireEvent.click(discard());
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onDiscard).toHaveBeenCalledTimes(1);
    expect(words().textContent).toBe('SSH access switched on');

    // Stale: the amber note as a status; Save off, Discard on.
    rerender(<CardFooter changes={2} onSave={onSave} onDiscard={onDiscard} stale />);
    const note = screen.getByRole('status');
    expect(note.textContent).toBe('Changed elsewhere since you started: Discard to load the new values.');
    expect(note.className).toContain('text-warn-text');
    expect(save()).toBeDisabled();
    expect(discard()).not.toBeDisabled();

    // Invalid (the card shows why next to its field): Save off, no note.
    rerender(<CardFooter changes={1} onSave={onSave} onDiscard={onDiscard} invalid />);
    expect(save()).toBeDisabled();
    expect(discard()).not.toBeDisabled();
    expect(screen.queryByRole('status')).toBeNull();
    expect(words().textContent).toBe('1 change');
  });

  it('a fresh Save opens the sign-in window inside the click', async () => {
    const send = vi.fn(async () => SERVER);
    const { container } = await mount(<FreshCard send={send} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(words().textContent).toBe('2 changes');
    const btn = screen.getByRole('button', { name: 'Save (needs a fresh sign-in)' });
    expect(btn.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // The popup opens before the click handler returns: no await first.
    fireEvent.click(btn);
    expect(open).toHaveBeenCalledTimes(1);
    expect(btn.getAttribute('aria-disabled')).toBe('true');

    // A cancelled sign-in: the draft and "2 changes" stay, nothing shows.
    cancelFreshAuth();
    await waitFor(() => expect(btn.hasAttribute('aria-disabled')).toBe(false));
    expect(btn).not.toBeDisabled();
    expect(words().textContent).toBe('2 changes');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it('refusals: in use, fresh needed, plain text', async () => {
    const inUse = new ApiError('This template is in use.', 409, 'in_use');
    inUse.by = [{ kind: 'instance', id: 'nextcloud' }];
    const props = { changes: 1, onSave: noop, onDiscard: noop };
    const { container, rerender } = await mount(<CardFooter {...props} error={refusalOf(inUse)} />);
    let alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('This template is in use.');
    expect(alert.textContent).toContain('Used by:');
    expect(linkHref(screen.getByRole('link', { name: /nextcloud/ }))).toBe('/apps/instance/?id=nextcloud');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    const fresh = refusalOf(new ApiError('A fresh sign-in is required.', 403, 'fresh_auth_required'));
    const retry = vi.fn(() => Promise.resolve());
    rerender(<CardFooter {...props} error={fresh} retry={retry} />);
    // One alert (the line), FreshNote beside it, not inside it.
    alert = screen.getByRole('alert');
    expect(alert.textContent).toBe('A fresh sign-in is required.');
    expect(alert.querySelector('[data-ssh-fresh]')).toBeNull();
    expect(document.querySelector('[data-ssh-fresh]')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm with a fresh sign-in' }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // A fresh card without a retry: its onSave (which asks for a proof).
    const onSave = vi.fn();
    rerender(<CardFooter {...props} onSave={onSave} fresh error={fresh} />);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm with a fresh sign-in' }));
    expect(onSave).toHaveBeenCalledTimes(1);

    // Any other card without a retry: the text only, nothing re-sent without a proof.
    rerender(<CardFooter {...props} error={fresh} />);
    expect(screen.getByRole('alert').textContent).toBe('A fresh sign-in is required.');
    expect(document.querySelector('[data-ssh-fresh]')).toBeNull();

    rerender(<CardFooter {...props} error={refusalOf(new ApiError('Lifetime must be at least 1 hour.', 400))} />);
    alert = screen.getByRole('alert');
    expect(alert.textContent).toBe('Lifetime must be at least 1 hour.');
    // Never a toast.
    expect(document.querySelector('[data-sonner-toast]')).toBeNull();
  });

  it('carries hooks on Save and Discard, and a Discard label', async () => {
    const onDiscard = vi.fn();
    await mount(
      <CardFooter
        changes={1}
        onSave={noop}
        onDiscard={onDiscard}
        discardLabel="Revert"
        saveProps={{ id: 'save-limits', 'data-save': 'limits' }}
        discardProps={{ id: 'revert-limits', 'data-discard': 'limits' }}
      />
    );
    const s = save();
    const r = screen.getByRole('button', { name: 'Revert' });
    expect(screen.queryByRole('button', { name: 'Discard' })).toBeNull();
    expect(s.id).toBe('save-limits');
    expect(s.getAttribute('data-save')).toBe('limits');
    expect(r.id).toBe('revert-limits');
    expect(r.getAttribute('data-discard')).toBe('limits');
    // Hooks never override the footer's own wiring.
    expect(s.getAttribute('type')).toBe('button');
    fireEvent.click(r);
    expect(onDiscard).toHaveBeenCalledTimes(1);
  });

  it('is read-only while impersonating', async () => {
    await mount(
      <CardFooter changes={2} onSave={noop} onDiscard={noop} />,
      makeSession({ fresh_auth: FA, impersonation: IMPERSONATING })
    );
    await waitFor(() => expect(save()).toBeDisabled());
    expect(discard()).toBeDisabled();
    expect(save().getAttribute('title')).toBe(READ_ONLY_REASON);
    expect(discard().getAttribute('title')).toBe(READ_ONLY_REASON);
  });
});
