import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { InstanceAIResult, InstanceAIView } from '@portcullis/api';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { AIProvidersCard } from './ai-providers-card';
import { aiView, anthropic, provider } from './test-fixtures';
import { AXE_RULES, stubWide, type Sent } from '../../test/test-render';
import { renderPage, servePage } from '../../test/instance-render';
import { FAMILY } from '../../test/fixtures/instance';
import { IMPERSONATING, json, makeSession, type Route } from '../../../../packages/ui/test/session-fixture';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/apps/instance',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

const PUT = `PUT /api/instances/${FAMILY}/ai`;
const PROVIDERS = 'GET /api/ai/providers';
const google = provider({ name: 'gem', label: 'Gemini', kind: 'google', base_url: undefined });

/** instance-tabs.html's AI-unsupported frame: an AI page with two kinds. */
const page = (o: Partial<InstanceAIView> = {}) =>
  aiView({
    unsupported: 'Gitea has no MCP server Portcullis has vetted.',
    companions: [],
    providers: ['ollama', 'old-one'],
    provider_kinds: { openai_compatible: 'many', anthropic: 'one' },
    ...o,
  });

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const writes = (sent: Sent[]) => sent.filter((s) => s.method !== 'GET');
const boxes = () => Array.from(document.querySelectorAll<HTMLInputElement>('[data-ai-prov-sel]'));

function serve(routes: Record<string, Route> = {}, session = makeSession()) {
  return servePage({ session, routes: { [PROVIDERS]: () => json({ providers: [provider(), anthropic, google] }), ...routes } });
}

function show(o: { running?: boolean; view?: InstanceAIView } = {}) {
  const saved: InstanceAIResult[] = [];
  const r = renderPage(
    <AIProvidersCard id={FAMILY} view={o.view ?? page()} running={o.running ?? false} onSaved={(res) => saved.push(res)} />
  );
  return { ...r, saved };
}

describe('<AIProvidersCard>', () => {
  it('providers save asks while running, then PUT {providers}', async () => {
    const answer: InstanceAIResult = { ...page({ providers: ['ollama', 'anthropic'] }), restarts: true, warnings: [] };
    const sent = serve({ [PUT]: () => json(answer) });
    const { container, saved } = show({ running: true });
    await waitFor(() => expect(boxes()).toHaveLength(2));
    const card = q('[data-ai-providers-sel]')!;
    expect(within(card).getByRole('heading', { level: 2 })).toHaveTextContent('AI page: model providers');
    // Only the kinds the page supports; each with its kind and where its requests go.
    expect(boxes().map((b) => [b.value, b.checked])).toEqual([
      ['ollama', true],
      ['anthropic', false],
    ]);
    const labels = boxes().map((b) => b.closest('label')!.textContent);
    expect(labels).toEqual([
      'Local Ollama ollama · OpenAI-compatibleRequests go to ollama.lan (your network).',
      'Anthropic anthropic · Anthropic (at most one of this kind)Requests leave your network for api.anthropic.com.',
    ]);
    expect(card).toHaveTextContent('Selected but not offered (deleted, or a kind it no longer supports): old-one. Saving drops them.');
    expect(card).toHaveTextContent(
      'Everyone who can open this AI page can use every provider selected for it. The app is running: saving restarts it.'
    );
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    await userEvent.click(boxes()[1]!);
    const save = q<HTMLButtonElement>('[data-ai-prov-sel-save]')!;
    expect(save).toHaveTextContent('Save…');

    // Cancel: nothing sent.
    await userEvent.click(save);
    let dialog = await screen.findByRole('dialog', { name: 'Save the model providers?' });
    expect(dialog).toHaveTextContent('The app is running: saving its model providers restarts it.');
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
    await waitFor(() => expect(cancel).toHaveFocus());
    await userEvent.click(cancel);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(sent)).toEqual([]);

    await userEvent.click(save);
    dialog = await screen.findByRole('dialog', { name: 'Save the model providers?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(q('[data-ai-providers-sel] [data-ai-result]')).toHaveTextContent('Saved: the app restarts with them.'));
    // The one no longer offered is dropped.
    expect(writes(sent)).toEqual([
      { method: 'PUT', path: `/api/instances/${FAMILY}/ai`, query: '', body: { providers: ['ollama', 'anthropic'] } },
    ]);
    expect(saved).toEqual([answer]);
    expect(await screen.findByText(`Model providers of ${FAMILY} saved.`)).toBeInTheDocument();
  });

  it('a stopped page saves without asking; a refusal stays in the card', async () => {
    const sent = serve({ [PUT]: () => json({ error: 'at most one anthropic provider' }, 400) });
    show();
    await waitFor(() => expect(boxes()).toHaveLength(2));
    expect(q('[data-ai-providers-sel]')).not.toHaveTextContent('The app is running');
    await userEvent.click(q('[data-ai-prov-sel-save]')!);
    await waitFor(() => expect(q('[data-ai-result] [role="alert"]')).toHaveTextContent('at most one anthropic provider'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(writes(sent).map((s) => s.body)).toEqual([{ providers: ['ollama'] }]);
  });

  it('no provider of a supported kind: links to Settings → AI, Save disabled', async () => {
    serve({ [PROVIDERS]: () => json({ providers: [google] }) });
    show({ view: page({ providers: [] }) });
    const link = await screen.findByRole('link', { name: 'Settings → AI' });
    expect(link).toHaveAttribute('data-ai-goto-settings');
    expect(link.getAttribute('href')).toMatch(/^\/settings\/?\?section=ai$/);
    expect(q('[data-ai-providers-sel]')).toHaveTextContent(
      'No model provider of a kind this AI page supports (anthropic, openai_compatible). Add one in Settings → AI.'
    );
    expect(q<HTMLButtonElement>('[data-ai-prov-sel-save]')!.disabled).toBe(true);
  });

  it('the providers read error shows inline', async () => {
    serve({ [PROVIDERS]: () => json({ error: 'the providers store is locked' }, 503) });
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent('the providers store is locked');
  });

  it('impersonating: Save… is disabled with the reason', async () => {
    serve({}, makeSession({ impersonation: IMPERSONATING }));
    show();
    await waitFor(() => expect(boxes()).toHaveLength(2));
    await waitFor(() => expect(q<HTMLButtonElement>('[data-ai-prov-sel-save]')!.disabled).toBe(true));
    expect(q('[data-ai-providers-sel]')).toHaveTextContent(READ_ONLY_REASON);
  });
});
