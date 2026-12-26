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
    const note = container.querySelector('[data-mai-copied]')!;
    expect(note.getAttribute('aria-live')).toBe('polite');
    fireEvent.click(b);
    expect(writeText).toHaveBeenCalledWith(value);
    await waitFor(() => expect(note.textContent).toBe('Copied'));
    // The button keeps its words (its name holds them); the note goes after 1.5 s.
    expect(b.textContent).toBe('Copy');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    await waitFor(() => expect(note.textContent).toBe(''), { timeout: 3000 });

    writeText.mockImplementationOnce(() => Promise.reject(new Error('denied')));
    fireEvent.click(b);
    await waitFor(() => expect(note.textContent).toBe('Copy failed'));

    vi.stubGlobal('navigator', { ...navigator, clipboard: undefined });
    fireEvent.click(b);
    await waitFor(() => expect(note.textContent).toBe('Select and copy'));
  });

  it('names itself by the value when nothing else is given', async () => {
    serve({});
    renderPeople(<CopyButton value="https://mcp.example.org/mcp" />);
    expect(await screen.findByRole('button', { name: 'Copy https://mcp.example.org/mcp' })).toBeTruthy();
  });
});
