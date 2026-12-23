import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, waitFor, screen } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { AITab } from './ai-tab';
import { renderPage, servePage } from '../../test/instance-render';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { FAMILY } from '../../test/fixtures/instance';
import { json, makeSession } from '../../../../packages/ui/test/session-fixture';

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

function serve(routes = {}, session = makeSession()) {
  return servePage({ session, routes });
}

const mockAIView = {
  supported: true,
  ai_enabled: true,
  companions: [
    {
      name: 'mcp-claude',
      state: 'enabled',
      source: 'official',
      sentence: 'Claude Desktop and Code can use this app.',
      mcp_url: 'https://mcp.example.com/v1',
      server: 'https://app.example.com',
      identity: 'app_oauth',
      people_all: false,
      people: ['alice'],
      credentials: { active: 1, being_revoked: 0 },
      asks_to_confirm: [],
      never_allowed: [],
      enabled: true,
      mode: 'read_write',
      unmatched: [],
      own_rules: null,
    },
  ],
  providers: ['anthropic'],
  all_providers: [
    {
      name: 'anthropic',
      label: 'Anthropic',
      kind: 'anthropic',
      your_network: false,
      network_text: 'Requests leave your network for api.anthropic.com',
    },
  ],
};

const mockActivity = {
  entries: [
    {
      time: '2026-12-23T10:00:00Z',
      user: 'alice',
      client: 'Claude Desktop',
      tool: 'get_file',
      decision: 'allowed',
    },
  ],
  incomplete: false,
};

describe('<AITab>', () => {
  it('unsupported with alternative and provider kinds', async () => {
    const unsupportedView = {
      supported: false,
      why: 'This app does not expose an MCP server.',
      alternative: {
        label: 'Community MCP server (not vetted)',
        url: 'https://github.com/example/mcp-server',
      },
      provider_kinds: ['anthropic', 'openai'],
    };

    serve({
      [`GET /api/instances/${FAMILY}/ai`]: () => json(unsupportedView),
      [`GET /api/ai/providers`]: () => json({ providers: mockAIView.all_providers }),
    });

    const { container } = renderPage(<AITab instanceId={FAMILY} isRunning={false} />);
    await waitFor(() => expect(q('[data-ai-unsupported]')).toBeTruthy());

    expect(q('[data-ai-unsupported]')!.textContent).toContain('Not available for this app');
    expect(q('[data-ai-unsupported]')!.textContent).toContain('This app does not expose an MCP server.');

    // Check alternative section
    expect(document.body.textContent).toContain('An alternative not vetted by Portcullis');
    expect(document.body.textContent).toContain('Portcullis doesn\'t run it or check what it does.');

    const link = document.querySelector('a[href="https://github.com/example/mcp-server"]');
    expect(link).toBeTruthy();
    expect(link!.textContent).toBe('Community MCP server (not vetted)');

    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('AI off server-wide greys the switches and links to Settings → AI', async () => {
    const aiOffView = {
      ...mockAIView,
      ai_enabled: false,
    };

    serve({
      [`GET /api/instances/${FAMILY}/ai`]: () => json(aiOffView),
      [`GET /api/ai/activity`]: () => json(mockActivity),
    });

    renderPage(<AITab instanceId={FAMILY} isRunning={false} />);
    await waitFor(() => expect(q('[data-ai-tab]')).toBeTruthy());

    // Switches should be greyed
    expect(q('[data-ai-greyed]')).toBeTruthy();

    // Warning message
    expect(document.body.textContent).toContain('AI support is off on this Portcullis: the switches are greyed out.');

    // Link to Settings → AI
    const link = q('[data-ai-goto-settings]')!;
    expect(link.getAttribute('href')).toBe('/settings/?section=ai');
  });

  it('companion names render as text', async () => {
    const xssView = {
      ...mockAIView,
      companions: [
        {
          ...mockAIView.companions[0],
          name: '<script>alert("xss")</script>',
        },
      ],
    };

    serve({
      [`GET /api/instances/${FAMILY}/ai`]: () => json(xssView),
      [`GET /api/ai/activity`]: () => json(mockActivity),
    });

    const { container } = renderPage(<AITab instanceId={FAMILY} isRunning={false} />);
    await waitFor(() => expect(q('[data-ai-tab]')).toBeTruthy());

    // The companion name should be rendered as text, not executed as HTML
    expect(container.querySelector('script')).toBeNull();
    expect(document.body.textContent).toContain('<script>alert("xss")</script>');
  });
});
