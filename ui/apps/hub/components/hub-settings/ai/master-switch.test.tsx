/**
 * Plan 7e Task 4: the AI master switch applies at once (no longer part of
 * the form's save): it asks first with the old enabled warning, PUTs only
 * {enabled}, toasts; Cancel leaves it as it was. A dirty draft of the card
 * survives the refetch (Review Focus 5: the draft has no enabled).
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { MasterSwitch, MASTER_DESCRIPTION } from './master-switch';
import { aiSettings, hintOf, refusal, renderAI, renderCard, serveAI, writes } from './test-helpers';
import { json } from '../../../../../packages/ui/test/session-fixture';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const sw = () => screen.getByRole('switch', { name: 'AI support (master switch)' });

describe('<MasterSwitch>', () => {
  it('asks, applies at once, toasts; Cancel keeps it', async () => {
    stubWide(true);
    const off = aiSettings({ enabled: false });
    const { sent } = serveAI({ 'PUT /api/ai/settings': () => json(off) }, { settings: [aiSettings(), off] });
    const { container } = renderCard();
    await screen.findByRole('region', { name: 'AI support' });
    await waitFor(() => expect(sw()).not.toBeDisabled());
    expect(sw().getAttribute('aria-checked')).toBe('true');
    expect(hintOf(sw())).toBe(MASTER_DESCRIPTION);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // Cancel: nothing sent, still on.
    fireEvent.click(sw());
    let dlg = await screen.findByRole('dialog', { name: 'Switch AI support off?' });
    expect(dlg.textContent).toContain(
      'Switching AI support off refuses every AI request and restarts every enabled app whose AI support is switched on.'
    );
    const cancel = within(dlg).getByRole('button', { name: 'Cancel' });
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    fireEvent.click(cancel);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(sw().hasAttribute('aria-busy')).toBe(false));
    expect(sw().getAttribute('aria-checked')).toBe('true');
    expect(writes(sent)).toEqual([]);

    // Approve: exactly {enabled: false}, the toast, the switch follows the refetch.
    fireEvent.click(sw());
    dlg = await screen.findByRole('dialog', { name: 'Switch AI support off?' });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Switch off' }));
    await screen.findByText('AI support is switched off.');
    expect(writes(sent)).toEqual(['PUT /api/ai/settings']);
    expect(sent.find((s) => s.method === 'PUT')!.body).toEqual({ enabled: false });
    await waitFor(() => expect(sw().getAttribute('aria-checked')).toBe('false'));
  });

  it('switching on asks with the on words', async () => {
    stubWide(true);
    const on = aiSettings();
    const { sent } = serveAI({ 'PUT /api/ai/settings': () => json(on) }, { settings: [aiSettings({ enabled: false }), on] });
    renderAI(<MasterSwitch enabled={false} />);
    await waitFor(() => expect(sw()).not.toBeDisabled());
    fireEvent.click(sw());
    const dlg = await screen.findByRole('dialog', { name: 'Switch AI support on?' });
    expect(dlg.textContent).toContain('Switching AI support on restarts every enabled app whose AI support is switched on.');
    fireEvent.click(within(dlg).getByRole('button', { name: 'Switch on' }));
    await screen.findByText('AI support is switched on.');
    expect(sent.find((s) => s.method === 'PUT')!.body).toEqual({ enabled: true });
  });

  it('a master switch keeps a dirty draft', async () => {
    stubWide(true);
    const off = aiSettings({ enabled: false });
    serveAI({ 'PUT /api/ai/settings': () => json(off) }, { settings: [aiSettings(), off] });
    renderCard();
    await screen.findByRole('region', { name: 'AI support' });
    await waitFor(() => expect(sw()).not.toBeDisabled());
    const cc = document.querySelector('[data-ai-client="claude_code"][data-ai-flag="offered"]') as HTMLInputElement;
    fireEvent.click(cc);
    fireEvent.change(document.getElementById('ai-lim-fanout')!, { target: { value: '3' } });
    const changes = () => document.querySelector('[data-card-changes]')!.textContent;
    expect(changes()).toBe('2 changes');

    fireEvent.click(sw());
    const dlg = await screen.findByRole('dialog', { name: 'Switch AI support off?' });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Switch off' }));
    await waitFor(() => expect(sw().getAttribute('aria-checked')).toBe('false'));
    // The refetch changed enabled only: the draft, its count and its warning stay.
    expect(changes()).toBe('2 changes');
    expect(cc.checked).toBe(false);
    expect((document.getElementById('ai-lim-fanout') as HTMLInputElement).value).toBe('3');
    expect(document.querySelector('[data-ai-save-warning]')!.textContent).toBe('Claude Code unticked: its connections end on save');
    expect(screen.queryByText(/Changed elsewhere/)).toBeNull();
  });

  it('a refusal shows under the switch', async () => {
    stubWide(true);
    serveAI({ 'PUT /api/ai/settings': () => refusal(500, 'the gate file could not be written') });
    renderAI(<MasterSwitch enabled />);
    await waitFor(() => expect(sw()).not.toBeDisabled());
    fireEvent.click(sw());
    const dlg = await screen.findByRole('dialog', { name: 'Switch AI support off?' });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Switch off' }));
    expect((await screen.findByRole('alert')).textContent).toBe('the gate file could not be written');
    expect(sw().getAttribute('aria-checked')).toBe('true');
  });

  it('impersonating: off, nothing asked or sent', async () => {
    stubWide(true);
    const { sent } = serveAI({}, { impersonating: true });
    const { container } = renderAI(<MasterSwitch enabled />);
    await waitFor(() => expect(screen.getByText(READ_ONLY_REASON)).toBeTruthy());
    expect(sw()).toBeDisabled();
    fireEvent.click(sw());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(writes(sent)).toEqual([]);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });
});
