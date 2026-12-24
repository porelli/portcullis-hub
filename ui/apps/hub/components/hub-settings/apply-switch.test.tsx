/**
 * Plan 7.0 Task 5: a plain on/off switch that applies at once (mockup
 * notes, choice 3): busy while it runs, a toast on success, a refusal
 * inline under it with the switch unchanged. The toast region is Plan 1's
 * <Toaster>, carrying id="toast" (the old UI's #toast).
 */
import * as React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { ApiError } from '@portcullis/api';
import { READ_ONLY_REASON, Toaster } from '@portcullis/ui';
import { ApplySwitch } from './apply-switch';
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

describe('<ApplySwitch>', () => {
  it('applies at once with a toast; a refusal stays inline and the switch is unchanged', async () => {
    let d = deferred<string | void>();
    const onApply = vi.fn((_next: boolean) => d.promise);
    const { container } = mount(<ApplySwitch checked={false} label="Password" onApply={onApply} />);
    const sw = await screen.findByRole('switch', { name: 'Password' });
    expect(sw.getAttribute('aria-checked')).toBe('false');
    expect(sw.textContent).toContain('off');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // Busy while it runs; the old state stays.
    fireEvent.click(sw);
    expect(onApply).toHaveBeenCalledWith(true);
    expect(sw.getAttribute('aria-busy')).toBe('true');
    expect(sw).toBeDisabled();
    expect(sw.getAttribute('aria-checked')).toBe('false');
    d.resolve('Password is switched on.');
    const region = document.getElementById('toast')!;
    expect(region).not.toBeNull();
    await waitFor(() => expect(region.textContent).toContain('Password is switched on.'));
    await waitFor(() => expect(sw).not.toBeDisabled());
    expect(sw.hasAttribute('aria-busy')).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();

    // A refusal: inline under the switch, no toast, the switch as it was.
    d = deferred<string | void>();
    fireEvent.click(sw);
    d.reject(new ApiError("Password can't be switched on while Strong is the default.", 409));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe("Password can't be switched on while Strong is the default.");
    expect(sw.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(region.textContent).not.toContain("can't be switched on");
    expect(sw.getAttribute('aria-checked')).toBe('false');
    expect(sw).not.toBeDisabled();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // The next try clears it; a cancelled sign-in (no text) shows nothing.
    d = deferred<string | void>();
    fireEvent.click(sw);
    expect(screen.queryByRole('alert')).toBeNull();
    d.reject(new Error(''));
    await waitFor(() => expect(sw).not.toBeDisabled());
    expect(screen.queryByRole('alert')).toBeNull();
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
