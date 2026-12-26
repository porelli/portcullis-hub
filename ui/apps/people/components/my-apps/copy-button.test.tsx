/**
 * Plan 9f Task 5: the Copy button (web/myai.js copyBtn and copy()): the
 * exact string, byte for byte, its words for 1.5 s, and it works while
 * impersonating (not a write).
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { CopyButton } from './copy-button';
import { AXE_RULES, renderPeople, serve } from './test-fixtures';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('<CopyButton>', () => {
  it('copies the exact string and says so', async () => {
    serve({}, { imp: true });
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const value = 'claude mcp add "x" <y> & z';
    const { container } = renderPeople(<CopyButton value={value} what="the command" />);
    const b = await screen.findByRole('button', { name: 'Copy the command' });
    expect(b.getAttribute('data-mai-copy')).toBe(value);
    expect(b).not.toBeDisabled();
    expect(b.textContent).toBe('Copy');
    fireEvent.click(b);
    expect(writeText).toHaveBeenCalledWith(value);
    await waitFor(() => expect(b.textContent).toBe('Copied'));
    expect(container.querySelector('[aria-live="polite"]')!.textContent).toBe('Copied');
    // Back to Copy after 1.5 s.
    await waitFor(() => expect(b.textContent).toBe('Copy'), { timeout: 3000 });
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    writeText.mockImplementationOnce(() => Promise.reject(new Error('denied')));
    fireEvent.click(b);
    await waitFor(() => expect(b.textContent).toBe('Copy failed'));

    vi.stubGlobal('navigator', { ...navigator, clipboard: undefined });
    fireEvent.click(b);
    await waitFor(() => expect(b.textContent).toBe('Select and copy'));
  });

  it('names itself by the value when nothing else is given', async () => {
    serve({});
    renderPeople(<CopyButton value="https://mcp.example.org/mcp" />);
    expect(await screen.findByRole('button', { name: 'Copy https://mcp.example.org/mcp' })).toBeTruthy();
  });
});
