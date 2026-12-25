/**
 * Plan 7e Task 4: the AI support card (the old aiSettingsHtml /
 * saveAISettings): the no-gate note, the clients' flags, the Portcullis
 * MCP, the connection length and the rate limits with the API's bounds,
 * the origins and the reach note, and the footer's save: only what
 * changed, consequences asked in a dialog (no more
 * confirm(warn.join(…))), "Saved." or the refusal in #ai-settings-result.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { aiSettings, countsInvalidated, hintOf, refusal, renderCard, seedCounts, serveAI, writes } from './test-helpers';
import { json } from '../../../../../packages/ui/test/session-fixture';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const card = () => screen.findByRole('region', { name: 'AI support' });
const flag = (k: string, f: string) => document.querySelector(`[data-ai-client="${k}"][data-ai-flag="${f}"]`) as HTMLInputElement;
const input = (id: string) => document.getElementById(id) as HTMLInputElement;
const save = () => screen.getByRole('button', { name: 'Save AI settings' });
const changes = () => document.querySelector('[data-card-changes]')!.textContent;

const NO_GATE =
  'This core has no mcp-gate. The Hub has no usable gate recipient (HUB_MCP_GATE_RECIPIENT_FILE) or gate secret (HUB_MCP_GATE_SECRET_FILE), so every AI request is refused. These settings are kept and apply once the gate is there.';
const CONNECTION_NOTE =
  "After that the person signs in again in their AI assistant. Access tokens last 5 minutes; refresh tokens don't rotate (Keycloak can't do it per client), so Disconnect and the limits above are what end a connection.";
const REACH =
  'Claude desktop and claude.ai connect from Anthropic’s servers (160.79.104.0/21): auth.example.test and every app host must be reachable from the internet.';
const UNTICK_CC = "Unticking Claude Code deletes its Keycloak client: everyone's connections through it end.";

describe('<AISupportCard>', () => {
  it('no gate note', async () => {
    stubWide(true);
    serveAI({}, { settings: [aiSettings({ gate_present: false })] });
    const { container } = renderCard();
    const c = await card();
    expect(c.id).toBe('ai-support');
    const form = c.querySelector('form#ai-settings-form')!;
    expect(form).not.toBeNull();
    const note = c.querySelector('[data-ai-no-gate]') as HTMLElement;
    expect(note.textContent).toBe(NO_GATE);
    expect(note.querySelector('b')!.textContent).toBe('This core has no mcp-gate.');
    expect([...note.querySelectorAll('code')].map((e) => e.textContent)).toEqual([
      'HUB_MCP_GATE_RECIPIENT_FILE',
      'HUB_MCP_GATE_SECRET_FILE',
    ]);
    // First in the card's body: before the master switch.
    const sw = screen.getByRole('switch', { name: 'AI support (master switch)' });
    expect(note.compareDocumentPosition(sw) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(c.textContent).toContain(
      'People’s AI assistants (Claude, Claude Code, other MCP clients) use their apps as them, through core’s mcp-gate. Each app’s AI tab switches it on for that app.'
    );
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('no note with a gate', async () => {
    stubWide(true);
    serveAI();
    renderCard();
    const c = await card();
    expect(c.querySelector('[data-ai-no-gate]')).toBeNull();
  });

  it('clients, flags and labels', async () => {
    stubWide(true);
    serveAI();
    const { container } = renderCard();
    const c = await card();
    const block = c.querySelector('#ai-clients') as HTMLElement;
    expect(within(block).getByRole('heading', { name: 'AI clients offered' })).toBeTruthy();
    const table = within(block).getByRole('table');
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Client',
      'Keycloak client',
      'Offered',
      'Portcullis admin MCP',
    ]);
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((r) => r.querySelector('code')!.textContent)).toEqual([
      'portcullis-ai-claude',
      'portcullis-ai-claude-code',
      'portcullis-ai-generic',
    ]);
    const want: Array<[string, string, boolean, boolean]> = [
      ['claude', 'Claude (claude.ai, Claude desktop, mobile)', true, true],
      ['claude_code', 'Claude Code', true, false],
      ['generic', 'Other MCP clients', false, false],
    ];
    for (const [k, label, offered, admin] of want) {
      expect(flag(k, 'offered').getAttribute('aria-label')).toBe(`${label} offered`);
      expect(flag(k, 'admin').getAttribute('aria-label')).toBe(`${label} may use the Portcullis admin MCP`);
      expect(flag(k, 'offered').checked).toBe(offered);
      expect(flag(k, 'admin').checked).toBe(admin);
    }
    expect(document.querySelectorAll('[data-ai-client]')).toHaveLength(6);
    expect(block.textContent).toContain(
      'Unticking a client deletes its Keycloak client, and everyone’s connections through it end. The admin MCP is off for every client by default: administrators only, and only through the clients ticked here.'
    );
    // The Portcullis MCP, its domain from the session.
    const mcp = c.querySelector('#ai-mcp') as HTMLElement;
    expect(within(mcp).getByRole('checkbox', { name: 'For administrators (hub.example.test/mcp)' })).toBeChecked();
    expect(within(mcp).getByRole('checkbox', { name: 'For people (people.example.test/mcp: their own account and apps)' })).toBeChecked();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // A flag is one change; both are sent under clients.
    fireEvent.click(flag('generic', 'admin'));
    expect(changes()).toBe('1 change');
    fireEvent.click(within(mcp).getByRole('checkbox', { name: /For people/ }));
    expect(changes()).toBe('2 changes');
  });

  it('phone: each client a stacked row with both checkboxes labelled', async () => {
    stubWide(false);
    serveAI();
    const { container } = renderCard();
    const c = await card();
    const block = c.querySelector('#ai-clients') as HTMLElement;
    expect(within(block).queryByRole('table')).toBeNull();
    const rows = [...block.querySelectorAll('[data-ai-client-row]')] as HTMLElement[];
    expect(rows.map((r) => r.getAttribute('data-ai-client-row'))).toEqual(['claude', 'claude_code', 'generic']);
    const cc = rows[1]!;
    expect(cc.textContent).toContain('Claude Code');
    expect(cc.querySelector('code')!.textContent).toBe('portcullis-ai-claude-code');
    expect(within(cc).getByText('Offered').closest('label')!.contains(flag('claude_code', 'offered'))).toBe(true);
    expect(
      within(cc).getByText('May use the Portcullis admin MCP').closest('label')!.contains(flag('claude_code', 'admin'))
    ).toBe(true);
    expect(document.querySelectorAll('[data-ai-client]')).toHaveLength(6);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('bounds label the fields; out of range refused at the field and not sent', async () => {
    stubWide(true);
    const { sent } = serveAI({}, { settings: [aiSettings({ bounds: { ...aiSettings().bounds, offline_idle_days: { min: 2, max: 21 } } })] });
    const { container } = renderCard();
    const c = await card();
    // Connection length: the labels, the values and the bounds from the API.
    const conn = c.querySelector('#ai-connection') as HTMLElement;
    expect(screen.getByLabelText('Unused for at most')).toBe(input('ai-idle'));
    expect(screen.getByLabelText('At most')).toBe(input('ai-max'));
    expect(input('ai-idle').value).toBe('14');
    expect(input('ai-max').value).toBe('60');
    expect(input('ai-idle').getAttribute('min')).toBe('2');
    expect(input('ai-idle').getAttribute('max')).toBe('21');
    expect(input('ai-max').getAttribute('max')).toBe('90');
    expect(hintOf(input('ai-idle'))).toBe('days (2–21)');
    expect(hintOf(input('ai-max'))).toBe('days (1–90)');
    expect(conn.textContent).toContain(CONNECTION_NOTE);

    // Rate limits: one field per limit, numeric, with the bounds; fanout's hint.
    const lim = c.querySelector('#ai-limits') as HTMLElement;
    const fields = [...lim.querySelectorAll('[data-ai-limit]')] as HTMLInputElement[];
    expect(fields.map((f) => f.id)).toEqual([
      'ai-lim-resource_rpm',
      'ai-lim-resource_burst',
      'ai-lim-person_rpm',
      'ai-lim-tool_calls_rpm',
      'ai-lim-confirmations_per_hour',
      'ai-lim-mints_per_minute',
      'ai-lim-fanout',
    ]);
    for (const f of fields) {
      expect(f.getAttribute('inputmode')).toBe('numeric');
      expect(f.getAttribute('min')).toBe('1');
    }
    expect(screen.getByLabelText('Requests per minute, per person and app')).toBe(input('ai-lim-resource_rpm'));
    expect(input('ai-lim-resource_rpm').value).toBe('60');
    const fanout = input('ai-lim-fanout');
    expect(fanout.getAttribute('max')).toBe('4');
    expect(hintOf(fanout)).toBe('at most 4');
    expect(lim.querySelector('.md\\:grid-cols-2')).not.toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // Out of range: said at the field, Save off, nothing sent.
    fireEvent.change(input('ai-idle'), { target: { value: '22' } });
    fireEvent.change(fanout, { target: { value: '5' } });
    expect(changes()).toBe('2 changes');
    const idleErr = document.getElementById(input('ai-idle').getAttribute('aria-errormessage')!)!;
    expect(idleErr.textContent).toBe('Between 2 and 21.');
    expect(input('ai-idle').getAttribute('aria-invalid')).toBe('true');
    expect(input('ai-idle').getAttribute('aria-describedby')!.split(' ')).toContain(idleErr.id);
    expect(document.getElementById(fanout.getAttribute('aria-errormessage')!)!.textContent).toBe('Between 1 and 4.');
    expect(input('ai-max').hasAttribute('aria-invalid')).toBe(false);
    expect(save()).toBeDisabled();
    fireEvent.click(save());
    expect(writes(sent)).toEqual([]);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // Not a whole number: the old words.
    fireEvent.change(input('ai-idle'), { target: { value: '' } });
    expect(document.getElementById(input('ai-idle').getAttribute('aria-errormessage')!)!.textContent).toBe(
      'Unused for at most must be a whole number'
    );
    // Back in range: only the field in error left.
    fireEvent.change(input('ai-idle'), { target: { value: '14' } });
    fireEvent.change(fanout, { target: { value: '4' } });
    expect(input('ai-idle').hasAttribute('aria-invalid')).toBe(false);
    expect(changes()).toBe('No changes');
  });

  it('origins and reach note', async () => {
    stubWide(true);
    const { sent } = serveAI({ 'PUT /api/ai/settings': () => json(aiSettings({ allowed_origins: ['https://claude.ai', 'https://chat.example.org'] })) });
    const { container } = renderCard();
    const c = await card();
    const block = c.querySelector('#ai-origins-block') as HTMLElement;
    const ta = input('ai-origins') as unknown as HTMLTextAreaElement;
    expect(ta.tagName).toBe('TEXTAREA');
    expect(screen.getByLabelText('Browser origins allowed to call')).toBe(ta);
    expect(ta.value).toBe('https://claude.ai');
    expect(block.textContent).toContain(
      'One per line, https://<host>[:port]. Empty: a request with an Origin header is refused; desktop and command-line clients send none.'
    );
    const reach = c.querySelector('[data-ai-reach]') as HTMLElement;
    expect(reach.textContent).toBe(REACH);
    expect(reach.querySelector('code')!.textContent).toBe('auth.example.test');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // Lines trimmed, blanks dropped; only the origins sent (no warnings: no dialog).
    fireEvent.change(ta, { target: { value: ' https://claude.ai \n\nhttps://chat.example.org' } });
    expect(changes()).toBe('1 change');
    fireEvent.click(save());
    await screen.findByText('AI settings saved.');
    expect(writes(sent)).toEqual(['PUT /api/ai/settings']);
    expect(sent.find((s) => s.method === 'PUT')!.body).toEqual({ allowed_origins: ['https://claude.ai', 'https://chat.example.org'] });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('save with consequences asks in a dialog', async () => {
    stubWide(true);
    const after = aiSettings({ clients: { ...aiSettings().clients, claude_code: { offered: false, admin: false } } });
    const { sent } = serveAI({ 'PUT /api/ai/settings': () => json(after) }, { settings: [aiSettings(), after] });
    const { container, client } = renderCard();
    const c = await card();
    expect(changes()).toBe('No changes');
    expect(c.querySelector('[data-ai-save-warning]')).toBeNull();

    fireEvent.click(flag('claude_code', 'offered'));
    expect(changes()).toBe('1 change');
    expect(c.querySelector('[data-ai-save-warning]')!.textContent).toBe('Claude Code unticked: its connections end on save');

    // Save: the dialog lists the sentence, Cancel focused; Cancel sends nothing.
    fireEvent.click(save());
    const dlg = await screen.findByRole('dialog', { name: 'Save the AI settings?' });
    expect([...dlg.querySelectorAll('li')].map((l) => l.textContent)).toEqual([UNTICK_CC]);
    const cancel = within(dlg).getByRole('button', { name: 'Cancel' });
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    expect(within(dlg).getByRole('button', { name: 'Save' })).toBeTruthy();
    expect((await axe(container.ownerDocument.body, AXE_RULES)).violations).toEqual([]);
    fireEvent.click(cancel);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(sent)).toEqual([]);
    expect(changes()).toBe('1 change');

    // Save again, approve: only the flag is sent.
    seedCounts(client);
    fireEvent.click(save());
    const dlg2 = await screen.findByRole('dialog', { name: 'Save the AI settings?' });
    fireEvent.click(within(dlg2).getByRole('button', { name: 'Save' }));
    await screen.findByText('AI settings saved.');
    expect(writes(sent)).toEqual(['PUT /api/ai/settings']);
    expect(sent.find((s) => s.method === 'PUT')!.body).toEqual({ clients: { claude_code: { offered: false } } });
    const result = c.querySelector('#ai-settings-result') as HTMLElement;
    await waitFor(() => expect(result.textContent).toBe('Saved.'));
    expect(changes()).toBe('No changes');
    expect(flag('claude_code', 'offered').checked).toBe(false);
    expect(countsInvalidated(client)).toBe(true);
  });

  it('a refusal shows in #ai-settings-result and keeps the draft', async () => {
    stubWide(true);
    const { sent } = serveAI({ 'PUT /api/ai/settings': () => refusal(400, 'offline_idle_days must be at most offline_max_days') });
    renderCard();
    const c = await card();
    fireEvent.change(input('ai-idle'), { target: { value: '30' } });
    fireEvent.change(input('ai-max'), { target: { value: '20' } });
    fireEvent.click(save());
    const result = c.querySelector('#ai-settings-result') as HTMLElement;
    await waitFor(() => expect(within(result).getByRole('alert').textContent).toBe('offline_idle_days must be at most offline_max_days'));
    expect(sent.find((s) => s.method === 'PUT')!.body).toEqual({ offline_idle_days: 30, offline_max_days: 20 });
    // The settings are read again; the draft stays.
    await waitFor(() => expect(sent.filter((s) => s.method === 'GET' && s.path === '/api/ai/settings').length).toBeGreaterThan(1));
    expect(input('ai-idle').value).toBe('30');
    expect(input('ai-max').value).toBe('20');
    expect(changes()).toBe('2 changes');
    expect(screen.queryByText('AI settings saved.')).toBeNull();
    expect(save()).not.toBeDisabled();
  });

  it('impersonating: every control off, nothing sent', async () => {
    stubWide(true);
    const { sent } = serveAI({}, { impersonating: true });
    const { container } = renderCard();
    const c = await card();
    await waitFor(() => expect(screen.getByRole('switch', { name: 'AI support (master switch)' })).toBeDisabled());
    for (const el of c.querySelectorAll('input, textarea')) expect(el).toBeDisabled();
    expect(save()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Discard' })).toBeDisabled();
    expect(c.textContent).toContain(READ_ONLY_REASON);
    fireEvent.click(screen.getByRole('switch', { name: 'AI support (master switch)' }));
    fireEvent.click(save());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(writes(sent)).toEqual([]);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });
});
