import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { CodeDialog } from './code-dialog';
import { AXE_RULES, stubWide } from '../../test/test-render';

const ID = 'build-2';
const CODE = 'pcenr1.build-2.8f3kQ2vR7wXbN1mZ4tY6uP0sLd9hJc5aE2iGo7Ue.k3V';

beforeEach(() => {
  stubWide(true);
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** The page side: the code in state until the dialog says it closed. */
function Page({ onClosed }: { onClosed?: () => void }) {
  const [enrol, setEnrol] = React.useState<{ id: string; code: string } | null>({ id: ID, code: CODE });
  return (
    <div>
      <button type="button">Outside</button>
      {enrol && (
        <CodeDialog
          id={enrol.id}
          code={enrol.code}
          onClose={() => {
            setEnrol(null);
            onClosed?.();
          }}
        />
      )}
    </div>
  );
}

const box = () => document.querySelector<HTMLElement>('[data-ssh-code-box]');
const area = () => document.querySelector<HTMLTextAreaElement>('textarea[data-ssh-code]');

/** True when any element's value, text or attribute holds the code. */
function domHoldsCode(): boolean {
  if ((document.documentElement.outerHTML || '').includes(CODE)) return true;
  for (const el of Array.from(document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea'))) {
    if (el.value.includes(CODE)) return true;
  }
  return false;
}

function nothingStored() {
  for (const s of [localStorage, sessionStorage]) {
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i) || '';
      expect(k + (s.getItem(k) || '')).not.toContain(CODE);
    }
  }
  expect(location.href).not.toContain(CODE);
}

describe('<CodeDialog>', () => {
  it('shown once and dropped', async () => {
    const onClosed = vi.fn();
    const { baseElement } = render(<Page onClosed={onClosed} />);
    const dialog = await screen.findByRole('dialog', { name: `Enrol ${ID}` });
    expect(box()).toBe(dialog);
    expect(dialog.textContent).toContain(
      `Enrolment code for ${ID}. It's shown once and works for 15 minutes. Save it on the host as code.txt and run:`
    );
    expect(dialog.textContent).toContain('sudo portcullis host enroll < code.txt');
    expect(dialog.textContent).toContain("It isn't stored in the browser or the address bar.");

    // The textarea holds the code, read-only, focused and selected.
    const ta = area()!;
    expect(ta.getAttribute('aria-label')).toBe(`Enrolment code for ${ID}`);
    expect(ta.readOnly).toBe(true);
    expect(ta.value).toBe(CODE);
    await waitFor(() => expect(document.activeElement).toBe(ta));
    expect(ta.selectionStart).toBe(0);
    expect(ta.selectionEnd).toBe(CODE.length);
    nothingStored();
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);

    // A click outside keeps it open.
    fireEvent.pointerDown(document.body);
    fireEvent.mouseDown(document.body);
    fireEvent.focusIn(screen.getByRole('button', { name: 'Outside', hidden: true }));
    expect(box()).not.toBeNull();
    expect(area()!.value).toBe(CODE);

    // Done closes it; then no node holds the code.
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(box()).toBeNull());
    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(domHoldsCode()).toBe(false);
    nothingStored();
  });

  it('Esc closes it and drops the code', async () => {
    render(<Page />);
    await screen.findByRole('dialog');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(box()).toBeNull());
    expect(domHoldsCode()).toBe(false);
  });

  it('pagehide clears it', async () => {
    const onClosed = vi.fn();
    render(<Page onClosed={onClosed} />);
    await screen.findByRole('dialog');
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    await waitFor(() => expect(box()).toBeNull());
    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(domHoldsCode()).toBe(false);
  });

  it('drops the code even when the page keeps passing it', async () => {
    render(<CodeDialog id={ID} code={CODE} onClose={() => {}} />);
    await screen.findByRole('dialog');
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(box()).toBeNull());
    expect(domHoldsCode()).toBe(false);
  });

  it('copies the code and the command; a clipboard failure says to select it', async () => {
    const writeText = vi.fn<(t: string) => Promise<void>>(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<Page />);
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: 'Copy the code' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(CODE));
    expect(await screen.findByText('Copied.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Copy the command' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('sudo portcullis host enroll < code.txt'));

    writeText.mockRejectedValue(new Error('denied'));
    const ta = area()!;
    ta.setSelectionRange(0, 0);
    fireEvent.click(screen.getByRole('button', { name: 'Copy the code' }));
    expect(await screen.findByText('Select the code and copy it.')).toBeTruthy();
    expect(ta.selectionEnd).toBe(CODE.length);
    nothingStored();
  });

  it('is a bottom sheet on a phone and passes axe', async () => {
    stubWide(false);
    const { baseElement } = render(<Page />);
    const dialog = await screen.findByRole('dialog');
    expect(dialog.className).toContain('max-md:bottom-0');
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);
  });
});
