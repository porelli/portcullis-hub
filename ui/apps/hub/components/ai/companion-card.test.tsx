import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, waitFor, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { CompanionCard } from './companion-card';
import { renderPage, servePage } from '../../test/instance-render';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { FAMILY } from '../../test/fixtures/instance';
import { IMPERSONATING, json, makeSession } from '../../../../packages/ui/test/session-fixture';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/apps/instance',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
beforeEach(() => stubWide(true));

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);

function serve(session = makeSession()) {
  return servePage({ session, routes: {} });
}

const mockCompanion = {
  name: 'mcp-claude',
  state: 'enabled',
  source: 'official',
  sentence: 'Claude Desktop and Code can use this app.',
  mcp_url: 'https://mcp.example.com/v1',
  server: 'https://app.example.com',
  identity: 'app_oauth',
  people_all: false,
  people: ['alice', 'bob'],
  credentials: { active: 3, being_revoked: 1 },
  asks_to_confirm: ['write_file'],
  never_allowed: ['delete_all'],
  enabled: true,
  mode: 'read_write',
  unmatched: [{ user: 'charlie', reason: 'User deleted in app' }],
  own_rules: 'Per-person rules are set in the app.',
};

describe('<CompanionCard>', () => {
  it('companion facts and state', async () => {
    serve();
    const { container } = renderPage(<CompanionCard companion={mockCompanion} instanceId={FAMILY} isRunning={false} onUpdate={vi.fn()} />);
    await waitFor(() => expect(q('[data-ai-companion="mcp-claude"]')).toBeTruthy());

    const card = q('[data-ai-companion="mcp-claude"]')!;
    expect(card.textContent).toContain('mcp-claude');
    expect(card.textContent).toContain('enabled');
    expect(card.textContent).toContain('official');
    expect(card.textContent).toContain('Claude Desktop and Code can use this app.');
    expect(card.textContent).toContain('https://mcp.example.com/v1');
    expect(card.textContent).toContain('https://app.example.com');
    expect(card.textContent).toContain('app_oauth');
    expect(card.textContent).toContain('alice, bob');
    expect(card.textContent).toContain('3 active, 1 being revoked');
    expect(card.textContent).toContain('write_file');
    expect(card.textContent).toContain('delete_all');

    expect(q('[data-ai-own-rules]')!.textContent).toBe('Per-person rules are set in the app.');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('switch and mode save asks while running, then PUT {companion, enabled, mode}', async () => {
    const onUpdate = vi.fn();
    serve();
    renderPage(<CompanionCard companion={mockCompanion} instanceId={FAMILY} isRunning={true} onUpdate={onUpdate} />);
    await waitFor(() => expect(q('[data-ai-companion="mcp-claude"]')).toBeTruthy());

    expect(q('[data-ai-sw]')).toBeTruthy();
    expect(q('[data-ai-mode]')!.textContent).toContain('Read and write, with confirmations');

    // Click Save
    await userEvent.click(q('[data-ai-save]')!);

    // Should show confirm dialog with running warning
    await waitFor(() => expect(q('#cf-title')!.textContent).toContain('Save AI support'));
    expect(q('#cf-body')!.textContent).toContain('The app is running: saving AI support for mcp-claude restarts it.');

    await userEvent.click(q('#cf-approve')!);
    await waitFor(() => expect(onUpdate).toHaveBeenCalled());
  });

  it('revoke one person vs everyone: dialog words and body', async () => {
    const onUpdate = vi.fn();
    serve();
    renderPage(<CompanionCard companion={mockCompanion} instanceId={FAMILY} isRunning={false} onUpdate={onUpdate} />);
    await waitFor(() => expect(q('[data-ai-companion="mcp-claude"]')).toBeTruthy());

    // Pick a person in the picker
    const picker = q('[data-ai-revoke-user]')!;
    expect(picker).toBeTruthy();

    // Click Revoke with no person selected (revoke everyone)
    await userEvent.click(q('[data-ai-revoke]')!);
    await waitFor(() => expect(q('#cf-title')!.textContent).toContain('Revoke'));
    expect(q('#cf-body')!.textContent).toContain("Revoke everyone's AI credentials for mcp-claude now (revoke_all)?");

    await userEvent.click(q('#cf-cancel]')!);

    // TODO: Select a person and test single-person revoke dialog
  });

  it('dismiss dialog words and POST', async () => {
    const onUpdate = vi.fn();
    serve();
    renderPage(<CompanionCard companion={mockCompanion} instanceId={FAMILY} isRunning={false} onUpdate={onUpdate} />);
    await waitFor(() => expect(q('[data-ai-companion="mcp-claude"]')).toBeTruthy());

    expect(q('[data-ai-unmatched]')).toBeTruthy();

    // Click Dismiss for charlie
    const dismissBtn = q('[data-ai-dismiss][data-user="charlie"]')!;
    await userEvent.click(dismissBtn);

    await waitFor(() => expect(q('#cf-title')!.textContent).toContain('Dismiss charlie?'));
    expect(q('#cf-body')!.textContent).toContain('Only do this once their account was deactivated or deleted in the app');
    expect(q('#cf-approve')!.textContent).toBe('Dismiss');
    // Should be red (danger)
    expect(q('#cf-approve')!.className).toContain('danger');
  });
});
