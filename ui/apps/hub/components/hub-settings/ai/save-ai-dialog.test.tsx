/**
 * Plan 7e Task 4: saveAIDialog(warnings) replaces the old
 * confirm(warn.join('\n\n') + '\n\nSave?'): a danger dialog listing each
 * consequence, Cancel focused; it resolves whether to save.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { ConfirmProvider } from '@portcullis/ui';
import { AXE_RULES } from '../../../test/test-render';
import { saveAIDialog } from './save-ai-dialog';

afterEach(cleanup);

const W = [
  "Unticking Claude Code deletes its Keycloak client: everyone's connections through it end.",
  "Unticking Other MCP clients deletes its Keycloak client: everyone's connections through it end.",
];

describe('saveAIDialog', () => {
  it('lists the warnings, Cancel focused; resolves the choice', async () => {
    const { baseElement } = render(<ConfirmProvider>{null}</ConfirmProvider>);
    let p!: Promise<boolean>;
    act(() => {
      p = saveAIDialog(W);
    });
    const dlg = await screen.findByRole('dialog', { name: 'Save the AI settings?' });
    expect([...dlg.querySelectorAll('ul > li')].map((l) => l.textContent)).toEqual(W);
    const cancel = within(dlg).getByRole('button', { name: 'Cancel' });
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    const ok = within(dlg).getByRole('button', { name: 'Save' });
    expect(ok.className).toContain('bg-danger');
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);
    fireEvent.click(cancel);
    await expect(p).resolves.toBe(false);

    act(() => {
      p = saveAIDialog(W.slice(0, 1));
    });
    const again = await screen.findByRole('dialog', { name: 'Save the AI settings?' });
    fireEvent.click(within(again).getByRole('button', { name: 'Save' }));
    await expect(p).resolves.toBe(true);
  });
});
