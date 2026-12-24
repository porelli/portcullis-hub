/**
 * Plan 7.0 Task 5: a plain on/off switch that applies at once (mockup
 * notes, choice 3): busy while it runs, a toast on success, a refusal
 * inline under it with the switch unchanged. The toast region is Plan 1's
 * <Toaster>, carrying id="toast" (the old UI's #toast).
 */
import * as React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { ApiError } from '@portcullis/api';
import { FreshAuthError, READ_ONLY_REASON, Toaster } from '@portcullis/ui';
import { APPLY_FALLBACK_MS, ApplySwitch } from './apply-switch';
import { AXE_RULES } from '../../test/test-render';
import { IMPERSONATING, json, makeSession, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mount(ui: React.ReactElement, session = makeSession()) {
  mockApi({ 'GET /api/session': () => json(session) });
  return renderWithSession(
    <>
      {ui}
      <Toaster />
    </>
  );
}

/** A deferred promise the test settles. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Busy: aria-disabled, never natively disabled (the focus stays on the switch). */
const inert = (el: HTMLElement) => el.getAttribute('aria-disabled') === 'true' && !el.hasAttribute('disabled');
const ready = (el: HTMLElement) => !el.hasAttribute('aria-disabled') && !el.hasAttribute('disabled');

/** The caller: its checked follows a "refetch" of what was applied. */
function Harness({ onApply }: { onApply: (next: boolean) => Promise<string | false | void> }) {
  const [checked, setChecked] = React.useState(false);
  const applied = React.useRef<boolean | null>(null);
  return (
    <>
      <ApplySwitch
        checked={checked}
        label="Password"
        onApply={(next) => {
          applied.current = next;
          return onApply(next);
        }}
      />
      <button type="button" onClick={() => applied.current !== null && setChecked(applied.current)}>
        Refetch
      </button>
    </>
  );
}

describe('<ApplySwitch>', () => {
  it('applies at once with a toast; a refusal stays inline and the switch is unchanged', async () => {
    let d = deferred<string | void>();
    const onApply = vi.fn((_next: boolean) => d.promise);
    const { container } = mount(<Harness onApply={onApply} />);
    const sw = await screen.findByRole('switch', { name: 'Password' });
    expect(sw.getAttribute('aria-checked')).toBe('false');
    expect(sw.textContent).toContain('off');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // Busy while it runs; the old state stays.
    fireEvent.click(sw);
    expect(onApply).toHaveBeenCalledWith(true);
    expect(sw.getAttribute('aria-busy')).toBe('true');
    expect(inert(sw)).toBe(true);
    expect(sw.getAttribute('aria-checked')).toBe('false');
    d.resolve('Password is switched on.');
    const region = document.getElementById('toast')!;
    expect(region).not.toBeNull();
    await waitFor(() => expect(region.textContent).toContain('Password is switched on.'));
    // Still busy until the caller's checked shows the new value: no second send.
    expect(inert(sw)).toBe(true);
    fireEvent.click(sw);
    expect(onApply).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Refetch' }));
    await waitFor(() => expect(ready(sw)).toBe(true));
    expect(sw.getAttribute('aria-checked')).toBe('true');
    expect(sw.hasAttribute('aria-busy')).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();

    // A refusal: inline under the switch, no toast, the switch as it was.
    d = deferred<string | void>();
    fireEvent.click(sw);
    expect(onApply).toHaveBeenLastCalledWith(false);
    d.reject(new ApiError("Password can't be switched off: the last administrators sign in with it.", 409));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe("Password can't be switched off: the last administrators sign in with it.");
    expect(sw.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(region.textContent).not.toContain("can't be switched off");
    expect(sw.getAttribute('aria-checked')).toBe('true');
    expect(ready(sw)).toBe(true);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // The next try clears it; a cancelled sign-in shows nothing.
    d = deferred<string | void>();
    fireEvent.click(sw);
    expect(screen.queryByRole('alert')).toBeNull();
    d.reject(new FreshAuthError('cancelled', ''));
    await waitFor(() => expect(ready(sw)).toBe(true));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('leaves busy after 5 s without a refetch, aria-checked unchanged', async () => {
    const d = deferred<string | void>();
    const onApply = vi.fn((_next: boolean) => d.promise);
    mount(<Harness onApply={onApply} />);
    const sw = await screen.findByRole('switch', { name: 'Password' });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      fireEvent.click(sw);
      await act(async () => {
        d.resolve(undefined);
        await d.promise;
      });
      // Resolved, but no refetch: still busy just before the fallback.
      act(() => vi.advanceTimersByTime(APPLY_FALLBACK_MS - 1));
      expect(inert(sw)).toBe(true);
      expect(sw.getAttribute('aria-busy')).toBe('true');
      act(() => vi.advanceTimersByTime(1));
      expect(ready(sw)).toBe(true);
      expect(sw.hasAttribute('aria-busy')).toBe(false);
      expect(sw.getAttribute('aria-checked')).toBe('false');
      expect(APPLY_FALLBACK_MS).toBe(5000);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a resolved false (a cancelled confirm) is ready at once: no toast, aria-checked unchanged', async () => {
    const d = deferred<string | false | void>();
    const onApply = vi.fn((_next: boolean) => d.promise);
    mount(<Harness onApply={onApply} />);
    const sw = await screen.findByRole('switch', { name: 'Password' });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      fireEvent.click(sw);
      expect(inert(sw)).toBe(true);
      await act(async () => {
        d.resolve(false);
        await d.promise;
      });
      // No 5 s wait: ready straight away.
      expect(ready(sw)).toBe(true);
      expect(sw.hasAttribute('aria-busy')).toBe(false);
      expect(sw.getAttribute('aria-checked')).toBe('false');
      expect(document.getElementById('toast')!.textContent).toBe('');
      expect(screen.queryByRole('alert')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
    // And it can be clicked again.
    fireEvent.click(sw);
    expect(onApply).toHaveBeenCalledTimes(2);
  });

  it('the focus stays on the switch through a busy apply', async () => {
    const d = deferred<string | void>();
    mount(<Harness onApply={() => d.promise} />);
    const sw = await screen.findByRole('switch', { name: 'Password' });
    sw.focus();
    fireEvent.click(sw);
    expect(inert(sw)).toBe(true);
    expect(document.activeElement).toBe(sw);
    await act(async () => {
      d.resolve(undefined);
      await d.promise;
    });
    expect(document.activeElement).toBe(sw);
    fireEvent.click(screen.getByRole('button', { name: 'Refetch' }));
    await waitFor(() => expect(ready(sw)).toBe(true));
    sw.focus();
    expect(document.activeElement).toBe(sw);
  });

  it('carries data-* hooks and an id on the switch element; a lock lead', async () => {
    mount(
      <ApplySwitch
        checked
        label="Password"
        onApply={async () => undefined}
        id="m-password"
        data-method="password"
        data-testhook="x"
        locked="can't be disabled"
        lockedLead="In use"
      />
    );
    const sw = await screen.findByRole('switch', { name: 'Password' });
    expect(sw.id).toBe('m-password');
    expect(sw.getAttribute('data-method')).toBe('password');
    expect(sw.getAttribute('data-testhook')).toBe('x');
    expect(document.querySelector('p.lockt')!.textContent).toBe("In use: can't be disabled.");
  });

  it('on reads on and asks for off', async () => {
    const onApply = vi.fn(async () => undefined);
    mount(<ApplySwitch checked label="AI access" onApply={onApply} />);
    const sw = await screen.findByRole('switch', { name: 'AI access' });
    expect(sw.getAttribute('aria-checked')).toBe('true');
    expect(sw.textContent).toContain('on');
    fireEvent.click(sw);
    expect(onApply).toHaveBeenCalledWith(false);
  });

  it('is read-only while impersonating', async () => {
    const onApply = vi.fn(async () => undefined);
    mount(<ApplySwitch checked label="Password" onApply={onApply} />, makeSession({ impersonation: IMPERSONATING }));
    const sw = await screen.findByRole('switch', { name: 'Password' });
    await waitFor(() => expect(sw).toBeDisabled());
    expect(sw.getAttribute('title')).toBe(READ_ONLY_REASON);
    fireEvent.click(sw);
    expect(onApply).not.toHaveBeenCalled();
  });
});
