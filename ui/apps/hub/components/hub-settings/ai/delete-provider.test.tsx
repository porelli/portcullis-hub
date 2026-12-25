/**
 * Plan 7e Task 5: deleting a model provider (was index.html
 * deleteAIProvider's confirm('Delete model provider ' + (p.label || name) +
 * ' (' + name + ')? Its secrets are removed. Refused while an AI page
 * selects it.')): one dialog with the old words; a provider an AI page
 * selects gets Close only and nothing is sent (Review Focus 4); a server
 * in_use keeps the dialog open with the users linked; a refusal after the
 * dialog closed lands in the card's notes; labels are text (Review Focus 6).
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { ProviderView } from '@portcullis/api';
import { AXE_RULES, linkHref, stubWide } from '../../../test/test-render';
import { json } from '../../../../../packages/ui/test/session-fixture';
import type { Route } from '../../../../../packages/ui/test/session-fixture';
import { useAIProviders } from '../../../lib/hub-settings/ai/queries';
import { ProvidersCard } from './providers-card';
import { deleteTitle, DELETE_BODY } from './delete-provider';
import { KINDS, PROVIDERS, provider, renderAI, seedCounts, countsInvalidated, serveAI, writes } from './test-helpers';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const HOSTILE = 'Azure <img src=x onerror=alert(1)>';
const SPARE = provider('spare', 'Spare key', 'anthropic');

function Harness() {
  const p = useAIProviders();
  return <ProvidersCard providers={p.data?.providers} kinds={p.data?.kinds} error={p.error} onRetry={() => void p.refetch()} />;
}

function mount(routes: Record<string, Route> = {}, providers: ProviderView[] = [...PROVIDERS, SPARE]) {
  stubWide(true);
  const served = serveAI({ 'GET /api/ai/providers': () => json({ providers, kinds: KINDS }), ...routes });
  const out = renderAI(<Harness />);
  return { ...out, ...served };
}

/** ⋯ → Delete… on the row of name; resolves the dialog. */
async function openDelete(name: string) {
  await userEvent.click(await screen.findByRole('button', { name: `More actions for ${name}` }));
  const item = await screen.findByRole('menuitem', { name: 'Delete…' });
  expect(item.getAttribute('data-ai-prov-del')).toBe(name);
  await userEvent.click(item);
  return screen.findByRole('dialog');
}

const providerReads = (sent: { method: string; path: string }[]) =>
  sent.filter((s) => s.method === 'GET' && s.path === '/api/ai/providers').length;

const inUse = (error: string, by: string) =>
  new Response(JSON.stringify({ error }), {
    status: 409,
    headers: { 'Content-Type': 'application/json', 'X-Portcullis-Error-Kind': 'in_use', 'X-Portcullis-Error-By': by },
  });

describe('deleteProvider', () => {
  it('delete asks with its words; approve deletes', async () => {
    const { sent, client, baseElement } = mount({ 'DELETE /api/ai/providers/spare': () => new Response(null, { status: 204 }) });
    seedCounts(client);
    const dlg = await openDelete('spare');
    expect(within(dlg).getByRole('heading').textContent).toBe('Delete the model provider Spare key (spare)?');
    expect(deleteTitle(SPARE)).toBe('Delete the model provider Spare key (spare)?');
    expect(dlg.textContent).toContain(DELETE_BODY);
    expect(DELETE_BODY).toBe('Its secrets are removed.');
    expect(dlg.querySelector('svg.lucide-trash-2, svg.lucide-trash2, [data-ai-del-icon] svg')).not.toBeNull();
    const go = within(dlg).getByRole('button', { name: 'Delete the provider' });
    expect(go.className).toMatch(/danger/);
    expect(go.getAttribute('data-ai-prov-del-go')).toBe('spare');
    expect(within(dlg).getByRole('button', { name: 'Cancel' }).getAttribute('data-ai-prov-del-cancel')).toBe('spare');
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);
    const before = providerReads(sent);
    await userEvent.click(go);
    await screen.findByText('Model provider spare deleted.');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(sent)).toEqual(['DELETE /api/ai/providers/spare']);
    await waitFor(() => expect(providerReads(sent)).toBeGreaterThan(before));
    expect(countsInvalidated(client)).toBe(true);
  });

  it('Cancel sends nothing; a hostile label is text in the title', async () => {
    const hostile = provider('azure', HOSTILE, 'azure_openai');
    const { sent, baseElement } = mount({}, [hostile]);
    const dlg = await openDelete('azure');
    expect(within(dlg).getByRole('heading').textContent).toBe(`Delete the model provider ${HOSTILE} (azure)?`);
    expect(baseElement.querySelector('img')).toBeNull();
    await userEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(sent)).toEqual([]);
  });

  it('refused while selected: Close only, nothing sent', async () => {
    const { sent, baseElement } = mount();
    const dlg = await openDelete('anthropic');
    expect(within(dlg).getByRole('heading').textContent).toBe('Delete the model provider Anthropic (anthropic)?');
    expect(dlg.textContent).toContain(DELETE_BODY);
    const alert = within(dlg).getByRole('alert');
    expect(alert.textContent).toBe(
      'Refused while an AI page selects it: librechat, openwebui-kids. Pick another provider in their AI tab first.'
    );
    expect(alert.className).toContain('text-danger-text');
    expect(within(dlg).queryByRole('button', { name: 'Delete the provider' })).toBeNull();
    const footer = [...dlg.querySelectorAll('button')].filter((b) => b.textContent === 'Close' && b.hasAttribute('data-ai-prov-del-cancel'));
    expect(footer).toHaveLength(1);
    // Beside Close, only the dialog's own ✕.
    expect([...dlg.querySelectorAll('button')].filter((b) => !footer.includes(b))).toHaveLength(1);
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);
    await userEvent.click(footer[0]!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(sent)).toEqual([]);
  });

  it('a server in_use shows the users in the dialog', async () => {
    let answer: Response = inUse('the model provider spare is selected by librechat', 'instance:librechat');
    const { sent, baseElement } = mount({ 'DELETE /api/ai/providers/spare': () => answer });
    const dlg = await openDelete('spare');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Delete the provider' }));
    const note = await within(dlg).findByRole('alert');
    expect(note.hasAttribute('data-in-use')).toBe(true);
    expect(note.textContent).toContain('the model provider spare is selected by librechat');
    expect(linkHref(within(note).getByRole('link'))).toBe('/apps/instance/?id=librechat');
    expect(screen.getByRole('dialog')).toBe(dlg);
    expect(screen.queryByText('Model provider spare deleted.')).toBeNull();
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);

    // Any other refusal: its text in the dialog.
    answer = json({ error: 'the providers file is locked' }, 503);
    await userEvent.click(within(dlg).getByRole('button', { name: 'Delete the provider' }));
    await waitFor(() => expect(within(dlg).getByRole('alert').textContent).toBe('the providers file is locked'));
    expect(writes(sent)).toEqual(['DELETE /api/ai/providers/spare', 'DELETE /api/ai/providers/spare']);

    // The note's link closes the dialog before it navigates.
    answer = inUse('the model provider spare is selected by librechat', 'instance:librechat');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Delete the provider' }));
    const link = await within(dlg).findByRole('link');
    link.addEventListener('click', (e) => e.preventDefault());
    await userEvent.click(link);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('a refusal after the dialog closed lands in the card notes', async () => {
    let release: (r: Response) => void = () => undefined;
    const { container } = mount({
      'DELETE /api/ai/providers/spare': () => new Promise<Response>((res) => (release = res)),
    });
    const dlg = await openDelete('spare');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Delete the provider' }));
    await userEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    release(inUse('the model provider spare is selected by librechat', 'instance:librechat'));
    const slot = container.querySelector('#ai-providers-result')!;
    await waitFor(() => expect(slot.textContent).toContain('the model provider spare is selected by librechat'));
    expect(linkHref(slot.querySelector('a')!)).toBe('/apps/instance/?id=librechat');
    expect(screen.queryByText('Model provider spare deleted.')).toBeNull();
  });
});
