/**
 * Plan 7e: the AI section in the old root #ai-root: the status line
 * (aiStatusLine of both reads), the jump links to its cards and blocks,
 * then the AI support card and the model providers card. Each read loads
 * and fails on its own, in its own card.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { SectionStatusLine, SectionStatusProvider } from '../section-status';
import { AiSection, AI_JUMPS } from './ai';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { aiSettings, renderAI, serveAI } from '../ai/test-helpers';
import { json } from '../../../../../packages/ui/test/session-fixture';
import type { Route } from '../../../../../packages/ui/test/session-fixture';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mount(routes: Record<string, Route> = {}) {
  stubWide(true);
  const served = serveAI(routes);
  const out = renderAI(
    <SectionStatusProvider>
      <SectionStatusLine />
      <AiSection query={new URLSearchParams()} />
    </SectionStatusProvider>
  );
  return { ...out, ...served };
}

const status = () => document.querySelector('[data-settings-status]')!.textContent;

const JUMPS = [
  ['AI support', '#ai-support'],
  ['Clients', '#ai-clients'],
  ['Portcullis MCP', '#ai-mcp'],
  ['Connection length', '#ai-connection'],
  ['Rate limits', '#ai-limits'],
  ['Allowed origins', '#ai-origins-block'],
  ['Model providers', '#ai-providers'],
];

const failed = (status: number, error: string): Route => () => json({ error }, status);

describe('<AiSection>', () => {
  it('renders in #ai-root with the status line and jump links', async () => {
    const { container } = mount();
    await screen.findByRole('region', { name: 'AI support' });
    expect([...container.querySelectorAll('[id$="-root"]')].map((e) => e.id)).toEqual(['ai-root']);
    const root = container.querySelector('#ai-root') as HTMLElement;
    expect(within(root).getByRole('heading', { level: 2, name: 'AI' })).toBeTruthy();
    await waitFor(() => expect(status()).toBe('AI support is on · 2 of 3 clients offered · 2 model providers'));

    const nav = within(root).getByRole('navigation', { name: 'On this page' });
    const links = within(nav).getAllByRole('link');
    expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual(JUMPS);
    expect(AI_JUMPS.map((j) => j.label)).toEqual(JUMPS.map(([l]) => l));
    // Every target is drawn.
    for (const [, href] of JUMPS) expect(root.querySelector(href!)).not.toBeNull();
    // The jump links come first, then the AI support card, then the providers card.
    expect(nav.compareDocumentPosition(root.querySelector('#ai-support')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(
      root.querySelector('#ai-support')!.compareDocumentPosition(root.querySelector('#ai-providers')!) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    await waitFor(() => expect(root.querySelectorAll('[data-ai-provider]')).toHaveLength(2));
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('the status line without a gate', async () => {
    mount({ 'GET /api/ai/settings': () => json(aiSettings({ gate_present: false })) });
    await waitFor(() => expect(status()).toBe('AI support is on, but every request is refused: no mcp-gate'));
  });

  it("one card's load error leaves the other", async () => {
    // The providers fail: the settings card works, the status line leaves the providers out.
    const a = mount({ 'GET /api/ai/providers': failed(500, 'providers file unreadable') });
    await screen.findByRole('region', { name: 'AI support' });
    await waitFor(() => expect(a.sent.some((s) => s.path === '/api/ai/providers')).toBe(true));
    await waitFor(() => expect(status()).toBe('AI support is on · 2 of 3 clients offered'));
    const provAlert = await screen.findByRole('alert');
    expect(provAlert.textContent).toContain("The model providers couldn't be loaded: 500 providers file unreadable.");
    expect(a.container.querySelector('#ai-providers')!.contains(provAlert)).toBe(true);
    expect(screen.queryByText(/The AI settings couldn't be loaded/)).toBeNull();
    cleanup();
    vi.unstubAllGlobals();

    // The settings fail: their words with Try again; the providers still load (the status line says so).
    let fail = true;
    const b = mount({
      'GET /api/ai/settings': (req) => (fail ? failed(503, 'the Hub is starting.')(req) : json(aiSettings())),
    });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain("The AI settings couldn't be loaded: 503 the Hub is starting.");
    expect(screen.queryByRole('region', { name: 'AI support' })).toBeNull();
    await waitFor(() => expect(status()).toBe("The AI settings couldn't be loaded · 2 model providers"));
    expect((await axe(b.container, AXE_RULES)).violations).toEqual([]);
    fail = false;
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    await screen.findByRole('region', { name: 'AI support' });
    await waitFor(() => expect(status()).toBe('AI support is on · 2 of 3 clients offered · 2 model providers'));
    expect(b.sent.filter((s) => s.path === '/api/ai/providers')).toHaveLength(1);
  });

  it('Add and Edit… open the provider sheet; closing gives the focus back', async () => {
    const { container } = mount();
    await waitFor(() => expect(container.querySelectorAll('[data-ai-provider]')).toHaveLength(2));
    const add = container.querySelector<HTMLButtonElement>('[data-ai-prov-add]')!;
    await waitFor(() => expect(add.disabled).toBe(false));
    add.focus();
    fireEvent.click(add);
    await waitFor(() => expect(document.getElementById('ai-modal-title')?.textContent).toBe('Add a model provider'));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(document.getElementById('ai-modal')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(add));

    const edit = container.querySelector<HTMLButtonElement>('[data-ai-prov-edit="anthropic"]')!;
    edit.focus();
    fireEvent.click(edit);
    await waitFor(() => expect(document.getElementById('ai-modal-title')?.textContent).toBe('Edit anthropic'));
    expect(document.getElementById('ai-prov-form')!.getAttribute('data-name')).toBe('anthropic');
    fireEvent.keyDown(document.activeElement || document.body, { key: 'Escape' });
    await waitFor(() => expect(document.getElementById('ai-modal')).toBeNull());
    // The table may have drawn its row again meanwhile: the focus is on that row's Edit….
    await waitFor(() => expect(document.activeElement?.getAttribute('data-ai-prov-edit')).toBe('anthropic'));
  });
});
