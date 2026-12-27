/**
 * Plan 9f Task 5: the "Connect your AI" card (web/myai.js cardHtml):
 * TestMyAICardCovers through the DOM (covered and separate apps, labels
 * as text, the published-identity line once), One app only, the admin URL
 * only when given and https, no client offered, and no card at all
 * without an AI app or the aggregate.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { axe } from 'vitest-axe';
import type { MyAICompanion } from '@portcullis/api';
import { ConnectAICard } from './connect-ai-card';
import { MyAppsPage } from './my-apps-page';
import { AXE_RULES, TOP, aiView, app, companion, json, renderPeople, serve, shown, view } from './test-fixtures';

afterEach(() => {
  cleanup();
});

const comp = (
  name: string,
  label: string,
  mode: string,
  identity: string,
  aggregate: boolean,
  over: Partial<MyAICompanion> = {}
) =>
  companion({
    name,
    label,
    url: 'https://x.example.org/' + name,
    identity_mode: identity as MyAICompanion['identity_mode'],
    mode: mode as MyAICompanion['mode'],
    official: true,
    aggregate,
    ...over,
  });

const COVERS = [
  app({
    id: 'aiapp',
    name: 'AI App',
    ai: {
      companions: [
        comp('tok', 'Tokens', 'read_write', 'app_token', true),
        comp('wiki', 'Wiki <b>', 'read_only', 'identity_headers', false, { official: false }),
      ],
    },
  }),
  app({
    id: 'homeauto',
    name: 'Home Assistant',
    ai: { companions: [comp('oauth', 'Home Assistant', 'read_write', 'app_oauth', false)] },
  }),
  app({ id: 'notes', name: 'Notes', ai: { companions: [comp('n', 'Notes', 'read_only', 'identity_headers', false)] } }),
];

describe('<ConnectAICard>', () => {
  it('covers, one app only, admin URL only for admins and https', async () => {
    serve({ 'GET /api/me/ai': () => json(aiView()) });
    const { container, unmount } = renderPeople(<ConnectAICard view={view({ ai: TOP, apps: COVERS })} />);
    const title = await shown(container, '#mai-title');
    await shown(container, '[data-mai-mine] h3');
    expect(title.tagName).toBe('H2');
    expect(title.textContent).toBe('Connect your AI');
    expect(container.querySelector('section')!.getAttribute('aria-labelledby')).toBe('mai-title');
    expect(container.textContent).toContain(
      'Use your apps from Claude or another AI assistant, as yourself. The AI can see and change only what you can. What it reads is sent to the AI provider you use. Deleting things always asks for your passkey in this browser.'
    );
    expect(container.querySelector('details.mai-what summary')!.textContent).toBe('What’s this?');
    expect(container.textContent).toContain(
      'Covers AI App (and anything added later). Wiki <b>, Home Assistant and Notes are connected separately (below).'
    );
    // Labels are text.
    expect(container.innerHTML).toContain('Wiki &lt;b&gt;');
    // The published-identity line once (on its row, not again in Steps).
    expect(container.textContent!.split('Use Claude’s published identity').length - 1).toBe(1);
    const h3 = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(h3).toEqual(['All my apps', 'One app only', 'Your AI connections', 'Recent AI activity']);
    // One row per companion: access words, community, Copy, Steps.
    const rows = [...container.querySelectorAll<HTMLElement>('.mai-app')];
    expect(rows.map((r) => r.querySelector('b')!.textContent)).toEqual([
      'Tokens',
      'Wiki <b>',
      'Home Assistant',
      'Notes',
    ]);
    expect(rows[0]!.textContent).toContain('read and write');
    expect(rows[0]!.textContent).not.toContain('community');
    expect(rows[1]!.textContent).toContain('read only');
    expect(rows[1]!.textContent).toContain('community');
    expect(rows[2]!.textContent).toContain('signs in with Home Assistant');
    expect(rows[2]!.querySelector('[data-mai-tabs]')).toBeNull();
    expect(rows[2]!.textContent).toContain(
      'claude mcp add --transport http --scope user home-assistant https://x.example.org/oauth'
    );
    expect(rows[2]!.textContent).toContain('Home Assistant handles the sign-in.');
    for (const r of rows) {
      expect(r.querySelector('details.mai-steps-box summary')!.textContent).toBe('Steps');
      expect(r.querySelector(`[data-mai-copy="https://x.example.org/${r.dataset.maiCompanion}"]`)).toBeTruthy();
    }
    // The aggregate URL with Copy; no admin row without admin_url.
    expect(container.querySelector('[data-mai-copy="https://mcp.example.org/mcp"]')).toBeTruthy();
    expect(container.textContent).not.toContain('Portcullis (administrators)');
    expect(container.querySelector('[data-mai-mine]')).toBeTruthy();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    unmount();

    // admin_url https: the row; http: none.
    const a = renderPeople(
      <ConnectAICard view={view({ ai: { ...TOP, admin_url: 'https://mcp.example.org/admin/mcp' }, apps: [] })} />
    );
    await shown(a.container, '#mai-title');
    expect(a.container.textContent).toContain('Portcullis (administrators)');
    expect(a.container.textContent).toContain(
      'Manage Portcullis from Claude Code or another client your administrator enabled it for.'
    );
    expect(a.container.querySelector('[data-mai-copy="https://mcp.example.org/admin/mcp"]')).toBeTruthy();
    expect(a.container.textContent).toContain('Covers your Portcullis account (and any app added later).');
    a.unmount();
    const h = renderPeople(
      <ConnectAICard view={view({ ai: { ...TOP, admin_url: 'http://mcp.example.org/admin/mcp' }, apps: [] })} />
    );
    await shown(h.container, '#mai-title');
    expect(h.container.textContent).not.toContain('Portcullis (administrators)');
  });

  it('no client offered', async () => {
    serve({ 'GET /api/me/ai': () => json(aiView()) });
    const { container } = renderPeople(<ConnectAICard view={view({ ai: { ...TOP, clients: {} }, apps: COVERS })} />);
    await shown(container, '#mai-title');
    expect(container.textContent).toContain('No AI client is offered right now; ask an administrator.');
    expect(container.querySelector('[data-mai-tabs]')).toBeNull();
    expect(container.querySelector('[data-mai-mine]')).toBeNull();
    expect(container.querySelector('[data-mai-copy]')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('no card without AI apps or the aggregate', async () => {
    serve({ 'GET /api/me/apps': () => json(view({ apps: [app({ id: 'plain', name: 'Plain' })] })) });
    const { container } = renderPeople(<MyAppsPage />);
    await shown(container, '[data-ma-app="plain"]');
    expect(container.querySelector('[data-mai-box]')).toBeNull();
    expect(container.querySelector('#mai-title')).toBeNull();
  });
});
