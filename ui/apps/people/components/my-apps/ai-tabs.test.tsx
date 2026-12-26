/**
 * Plan 9f Task 5: the steps tabs (web/myai.js steps() and selectTab):
 * TestMyAICardTabs (unique ids, each tab names its panel, one tab per set
 * in the tab order, the arrow keys, Home and End) and
 * TestMyAICardServerNames (each Claude Code command once, in its Copy
 * button, with a server name unique in the card).
 */
import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { AITabs } from './ai-tabs';
import { ConnectAICard } from './connect-ai-card';
import { AXE_RULES, TOP, aiView, app, companion, json, renderPeople, serve, shown, view } from './test-fixtures';

afterEach(() => {
  cleanup();
});

const AGG = { url: 'https://mcp.example.org/mcp', name: 'portcullis-apps', title: 'Portcullis apps', scope: 'mcp:all' };

describe('<AITabs>', () => {
  it('tabs name their panels, one in the tab order, arrow keys, Home and End', async () => {
    serve({});
    const { container } = renderPeople(
      <div>
        <AITabs top={TOP} r={AGG} domain="example.org" />
        <AITabs
          top={TOP}
          r={{ url: 'https://mcp.example.org/x/mcp', name: 'files', title: 'Files', scope: 'mcp:x.files' }}
          domain="example.org"
        />
      </div>
    );
    await shown(container, '[data-mai-tabs] [role="tab"]');
    const sets = [...container.querySelectorAll<HTMLElement>('[data-mai-tabs]')];
    expect(sets.length).toBe(2);
    const tabs = [...container.querySelectorAll<HTMLElement>('[role="tab"]')];
    expect(tabs.length).toBe(6);
    expect(new Set(tabs.map((t) => t.id)).size).toBe(6);
    for (const t of tabs) {
      const panel = document.getElementById(t.getAttribute('aria-controls')!)!;
      expect(panel.getAttribute('role')).toBe('tabpanel');
      expect(panel.getAttribute('aria-labelledby')).toBe(t.id);
      expect(panel.getAttribute('data-mai-panel')).toBe(t.getAttribute('data-mai-tab'));
    }
    for (const s of sets) {
      expect([...s.querySelectorAll('[role="tab"]')].filter((t) => t.getAttribute('tabindex') === '0').length).toBe(1);
      expect([...s.querySelectorAll('[role="tab"]')].map((t) => t.getAttribute('data-mai-tab'))).toEqual([
        'claude',
        'claude_code',
        'generic',
      ]);
      expect([...s.querySelectorAll('[role="tab"]')].map((t) => t.textContent)).toEqual([
        'Claude desktop / claude.ai',
        'Claude Code',
        'Other MCP clients',
      ]);
    }

    // The steps, word for word.
    const set = sets[0]!;
    const panel = (k: string) => set.querySelector<HTMLElement>(`[data-mai-panel="${k}"]`)!;
    expect(panel('claude').hidden).toBe(false);
    expect(panel('claude_code').hidden).toBe(true);
    expect(panel('claude').textContent).toContain('Open Claude → Customize → Connectors → Add custom connector.');
    expect(panel('claude').textContent).toContain('Name: Portcullis apps · URL: https://mcp.example.org/mcp');
    expect(panel('claude').textContent).toContain('OAuth Client ID mcp-claude');
    expect(panel('claude').textContent).toContain('Leave the client secret empty.');
    expect(panel('claude').textContent).toContain(
      'Claude connects from Anthropic’s servers, so this works only while example.org is reachable from the internet.'
    );
    const cmd =
      'claude mcp add --transport http --scope user --client-id mcp-claude-code --callback-port 33418 portcullis-apps https://mcp.example.org/mcp';
    expect(panel('claude_code').querySelector(`[data-mai-copy="${cmd}"]`)!.getAttribute('aria-label')).toBe(
      'Copy the command'
    );
    expect(panel('claude_code').textContent).toContain('Then start Claude Code, type /mcp, choose portcullis-apps');
    const g = panel('generic').textContent!;
    expect(g).toContain('Server URL: https://mcp.example.org/mcp');
    expect(g).toContain('Transport: Streamable HTTP');
    expect(g).toContain('Keycloak at auth.example.org');
    expect(g).toContain('Client ID mcp-generic');
    expect(g).toContain('no secret · PKCE S256 · redirect http://127.0.0.1/callback · scope mcp:all');
    expect(panel('generic').querySelector('[data-mai-copy="mcp-generic"]')).toBeTruthy();
    expect(panel('claude').querySelector('[data-mai-copy="mcp-claude"]')).toBeTruthy();

    // Keys: ArrowRight, ArrowLeft wrap; Home and End jump; the focus follows.
    const [claude, code, generic] = [...set.querySelectorAll<HTMLElement>('[role="tab"]')];
    claude!.focus();
    fireEvent.keyDown(claude!, { key: 'ArrowRight' });
    await waitFor(() => expect(code!.getAttribute('aria-selected')).toBe('true'));
    expect(document.activeElement).toBe(code);
    expect(code!.tabIndex).toBe(0);
    expect(claude!.tabIndex).toBe(-1);
    expect(panel('claude_code').hidden).toBe(false);
    expect(panel('claude').hidden).toBe(true);
    fireEvent.keyDown(code!, { key: 'End' });
    await waitFor(() => expect(document.activeElement).toBe(generic));
    fireEvent.keyDown(generic!, { key: 'ArrowRight' });
    await waitFor(() => expect(document.activeElement).toBe(claude));
    fireEvent.keyDown(claude!, { key: 'ArrowLeft' });
    await waitFor(() => expect(document.activeElement).toBe(generic));
    fireEvent.keyDown(generic!, { key: 'Home' });
    await waitFor(() => expect(document.activeElement).toBe(claude));
    // The other set didn't move; a click selects.
    expect(sets[1]!.querySelector('[data-mai-tab="claude"]')!.getAttribute('aria-selected')).toBe('true');
    fireEvent.click(sets[1]!.querySelector('[data-mai-tab="generic"]')!);
    await waitFor(() =>
      expect(sets[1]!.querySelector('[data-mai-tab="generic"]')!.getAttribute('aria-selected')).toBe('true')
    );
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('only the offered clients, or one line when none', async () => {
    serve({});
    const { container } = renderPeople(
      <div>
        <AITabs top={{ ...TOP, clients: { claude_code: TOP.clients.claude_code } }} r={AGG} domain="example.org" />
        <AITabs top={{ ...TOP, clients: {} }} r={AGG} domain="example.org" />
      </div>
    );
    await shown(container, '[role="tab"]');
    expect([...container.querySelectorAll('[role="tab"]')].map((t) => t.getAttribute('data-mai-tab'))).toEqual([
      'claude_code',
    ]);
    expect(container.textContent).toContain('No AI client is offered right now; ask an administrator.');
  });

  it('Claude Code commands use the unique server names', async () => {
    const c = (id: string, name: string, label: string) =>
      app({
        id,
        name: label,
        ai: { companions: [companion({ name, label, url: `https://mcp.example.org/${id}/mcp`, aggregate: true })] },
      });
    serve({ 'GET /api/me/ai': () => json(aiView()) });
    const { container } = renderPeople(
      <ConnectAICard
        view={view({
          ai: TOP,
          apps: [
            c('gitea', 'gitea', 'Gitea'),
            c('gitea-b', 'gitea', 'Gitea'),
            c('grafana', 'graf', 'Grafana'),
            c('pa', 'pa', 'Portcullis Apps'),
          ],
        })}
      />
    );
    await shown(container, '#mai-title');
    const seen: Record<string, number> = {};
    for (const b of container.querySelectorAll('[data-mai-copy^="claude mcp add"]')) {
      const m = /--callback-port 33418 ([a-z0-9-]+) https:\/\//.exec(b.getAttribute('data-mai-copy')!);
      if (m) seen[m[1]!] = (seen[m[1]!] || 0) + 1;
    }
    expect(seen).toEqual({
      'portcullis-apps': 1,
      'gitea-gitea': 1,
      'gitea-gitea-b': 1,
      grafana: 1,
      'portcullis-apps-pa': 1,
    });
    expect(
      container.querySelector(
        '[data-mai-copy="claude mcp add --transport http --scope user --client-id mcp-claude-code --callback-port 33418 portcullis-apps https://mcp.example.org/mcp"]'
      )
    ).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toContain('One app only');
  });
});
