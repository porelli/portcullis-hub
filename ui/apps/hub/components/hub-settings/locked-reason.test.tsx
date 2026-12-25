/**
 * Plan 7.0 Task 5: a refused switch stays visible, locked, with its reason
 * under it, never in a tooltip (mockup notes, choice 4).
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { LockedReason } from './locked-reason';
import { ApplySwitch } from './apply-switch';
import { AXE_RULES } from '../../test/test-render';
import { json, makeSession, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const REASON = 'the last administrators sign in with it, and Strong needs it';

describe('<LockedReason>', () => {
  it('reason under the switch, not a tooltip', async () => {
    mockApi({ 'GET /api/session': () => json(makeSession()) });
    const onApply = vi.fn(async () => undefined);
    const { container } = renderWithSession(
      <ApplySwitch checked label="YubiKey touch" onApply={onApply} locked={REASON} lockedCode="last_admin_method" />
    );
    const sw = await screen.findByRole('switch', { name: 'YubiKey touch' });
    const line = container.querySelector<HTMLElement>('p.lockt')!;
    expect(line.textContent).toBe("Can't be switched off: the last administrators sign in with it, and Strong needs it.");
    expect(line.getAttribute('data-locked')).toBe('last_admin_method');
    expect(line.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
    expect(container.querySelector('[title]')).toBeNull();
    await waitFor(() => expect(sw).toBeDisabled());
    expect(sw.getAttribute('aria-describedby')!.split(' ')).toContain(line.id);
    // The line comes after the switch in the page.
    expect(sw.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('a lead replaces "Can\'t be switched off"', () => {
    const { container } = render(
      <LockedReason id="r" code="in_use" lead="In use">
        can&apos;t be disabled.
      </LockedReason>
    );
    const line = container.querySelector('p')!;
    expect(line.textContent).toBe("In use: can't be disabled.");
    expect(line.getAttribute('data-locked')).toBe('in_use');
  });

  it('a reason ending in a full stop gets no second one', () => {
    const { container } = render(<LockedReason id="r">it is the default.</LockedReason>);
    expect(container.querySelector('p')!.textContent).toBe("Can't be switched off: it is the default.");
    expect(container.querySelector('p')!.hasAttribute('data-locked')).toBe(false);
  });
});
