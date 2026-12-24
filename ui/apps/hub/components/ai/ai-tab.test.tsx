import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import type { InstanceAIView } from '@portcullis/api';
import { AITab } from './ai-tab';
import { aiView, anthropic, companion, line, provider, running, stopped } from './test-fixtures';
import { AXE_RULES, linkHref, stubWide } from '../../test/test-render';
import { renderPage, servePage } from '../../test/instance-render';
import { FAMILY } from '../../test/fixtures/instance';
import { json } from '../../../../packages/ui/test/session-fixture';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/apps/instance',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

const AI = `GET /api/instances/${FAMILY}/ai`;
const ACTIVITY = 'GET /api/ai/activity';
const PROVIDERS = 'GET /api/ai/providers';

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const until = (sel: string) =>
  waitFor(() => {
    const el = q(sel);
    if (!el) throw new Error('no ' + sel);
    return el;
  });

function serve(view: InstanceAIView) {
  return servePage({
    routes: {
      [AI]: () => json(view),
      [ACTIVITY]: () => json({ lines: [line()], incomplete: false, older_not_loaded: false }),
      [PROVIDERS]: () => json({ providers: [provider(), anthropic] }),
    },
  });
}

const unsupported = (o: Partial<InstanceAIView> = {}) =>
  aiView({
    unsupported: 'Gitea has no MCP server Portcullis has vetted.',
    alternative: { name: 'gitea-mcp', source: 'https://github.com/example/gitea-mcp', note: 'community-maintained' },
    companions: [],
    provider_kinds: { openai_compatible: 'many', anthropic: 'one' },
    providers: ['ollama'],
    ...o,
  });

describe('<AITab>', () => {
  it('unsupported with alternative and provider kinds', async () => {
    const sent = serve(unsupported());
    const { container } = renderPage(<AITab inst={running} />);
    const p = await until('[data-ai-unsupported]');
    expect(q('[data-ai-tab]')).toHaveAttribute('data-ai-tab', FAMILY);
    expect(p).toHaveTextContent('Not available for this app: Gitea has no MCP server Portcullis has vetted.');
    const alt = q('[data-ai-alternative]')!;
    expect(alt).toHaveTextContent(
      "An alternative not vetted by Portcullis: gitea-mcp — https://github.com/example/gitea-mcp ↗ (community-maintained). Portcullis doesn't run it or check what it does."
    );
    expect(within(alt).getByText('not vetted by Portcullis').tagName).toBe('B');
    const link = within(alt).getByRole('link');
    expect(link).toHaveAttribute('href', 'https://github.com/example/gitea-mcp');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(link).toHaveAttribute('target', '_blank');
    // provider_kinds: the selection card, which reads the providers; no companions and no activity.
    await waitFor(() => expect(document.querySelectorAll('[data-ai-prov-sel]')).toHaveLength(2));
    expect(sent.filter((s) => s.path === '/api/ai/providers')).toHaveLength(1);
    expect(sent.some((s) => s.path === '/api/ai/activity')).toBe(false);
    expect(q('[data-ai-companion]')).toBeNull();
    expect(q('[data-ai-activity]')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // Without provider_kinds: no providers card, no providers read; an alternative that isn't https is text.
    cleanup();
    const sent2 = serve(
      unsupported({ provider_kinds: undefined, alternative: { name: 'x-mcp', source: 'javascript:alert(1)', note: '' } })
    );
    renderPage(<AITab inst={running} />);
    await until('[data-ai-unsupported]');
    expect(q('[data-ai-providers-sel]')).toBeNull();
    expect(within(q('[data-ai-alternative]')!).queryByRole('link')).toBeNull();
    expect(q('[data-ai-alternative]')).toHaveTextContent('x-mcp — javascript:alert(1).');
    await new Promise((r) => setTimeout(r, 20));
    expect(sent2.some((s) => s.path === '/api/ai/providers')).toBe(false);
  });

  it('AI off server-wide greys the switches and links to Settings → AI', async () => {
    serve(aiView({ master_off: true, companions: [companion({ status: 'unavailable' })] }));
    const { container } = renderPage(<AITab inst={running} />);
    const note = await until('[data-ai-greyed]');
    expect(q('[data-ai-tab]')).toHaveAttribute('data-ai-tab', FAMILY);
    expect(note).toHaveTextContent('AI support is off on this Portcullis: the switches are greyed out. Settings → AI');
    const link = within(note).getByRole('link', { name: 'Settings → AI' });
    expect(link).toHaveAttribute('data-ai-goto-settings');
    expect(linkHref(link)).toBe('/settings/?section=ai');
    await until('[data-ai-companion]');
    expect(q<HTMLInputElement>('[data-ai-sw]')!.disabled).toBe(true);
    expect(q<HTMLSelectElement>('[data-ai-mode]')!.disabled).toBe(true);
    expect(q<HTMLButtonElement>('[data-ai-save]')!.disabled).toBe(true);
    // The reason is on the page, not only a title; the companion says why it is unavailable.
    expect(q('[data-ai-companion]')).toHaveTextContent('AI support is off on this Portcullis (Settings → AI).');
    expect(q('[data-ai-companion]')).toHaveTextContent('On, but unavailable now: AI support is off on this Portcullis.');
    // No restart note while greyed; revoking still works.
    expect(q('[data-ai-restart-note]')).toBeNull();
    expect(q<HTMLButtonElement>('[data-ai-revoke]')!.disabled).toBe(false);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('refused: the reason and the app settings link', async () => {
    serve(aiView({ refused: 'its access policy lets everyone in' }));
    renderPage(<AITab inst={stopped} />);
    const note = await until('[data-ai-greyed]');
    expect(note).toHaveTextContent(
      "AI support can't be switched on: its access policy lets everyone in. Open the app's settings to change its access policy."
    );
    expect(linkHref(within(note).getByRole('link'))).toBe(`/apps/instance/?id=${FAMILY}&tab=settings`);
    await until('[data-ai-companion]');
    expect(q<HTMLInputElement>('[data-ai-sw]')!.disabled).toBe(true);
  });

  it('a tab read error shows inline', async () => {
    servePage({ routes: { [AI]: () => json({ error: 'the AI settings are locked' }, 503) } });
    renderPage(<AITab inst={running} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('the AI settings are locked');
    expect(q('[data-ai-tab]')).toHaveAttribute('data-ai-tab', FAMILY);
  });
});
