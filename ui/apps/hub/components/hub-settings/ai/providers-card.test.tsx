/**
 * Plan 7e Task 5: the model providers card (was index.html aiProvidersHtml;
 * the mockup's providers_card): the list with its words and hooks, the
 * phone cards with Edit… and Delete visible, the empty state, its own load
 * error, an unknown kind, impersonation, and every label as text (Review
 * Focus 6).
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import type { ProviderView } from '@portcullis/api';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { useAIProviders } from '../../../lib/hub-settings/ai/queries';
import { ProvidersCard, PROVIDERS_EMPTY, PROVIDERS_SUB } from './providers-card';
import { KINDS, PROVIDERS, provider, renderAI, serveAI, writes } from './test-helpers';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const q = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel);

/** The card from the ['ai','providers'] read, as the section draws it. */
function Harness(props: { onEdit?: (p: ProviderView) => void; onAdd?: () => void; note?: React.ReactNode }) {
  const p = useAIProviders();
  return (
    <ProvidersCard
      providers={p.data?.providers}
      kinds={p.data?.kinds}
      error={p.error}
      onRetry={() => void p.refetch()}
      {...props}
    />
  );
}

function mount(opts: { providers?: ProviderView[]; impersonating?: boolean; wide?: boolean } = {}, props = {}) {
  stubWide(opts.wide ?? true);
  const served = serveAI(
    opts.providers ? { 'GET /api/ai/providers': () => json({ providers: opts.providers, kinds: KINDS }) } : {},
    { impersonating: opts.impersonating }
  );
  return { ...renderAI(<Harness {...props} />), ...served };
}

const HOSTILE = 'Azure <img src=x onerror=alert(1)>';

describe('<ProvidersCard>', () => {
  it('rows, words and hooks', async () => {
    const onEdit = vi.fn();
    const onAdd = vi.fn();
    const { container, sent } = mount({}, { onEdit, onAdd });
    const card = await screen.findByRole('region', { name: /Model providers/ });
    expect(card.id).toBe('ai-providers');
    expect(card.textContent).toContain(PROVIDERS_SUB);
    await waitFor(() => expect(q('[data-ai-providers] table', card)).not.toBeNull());
    const rows = [...card.querySelectorAll<HTMLElement>('[data-ai-provider]')];
    expect(rows.map((r) => r.getAttribute('data-ai-provider'))).toEqual(['ollama', 'anthropic']);
    expect([...card.querySelectorAll('th')].map((t) => t.textContent)).toEqual([
      'Provider',
      'Kind',
      'Models',
      'Credentials',
      'Used by',
      'Actions',
    ]);
    const [ollama, anthropic] = rows as [HTMLElement, HTMLElement];
    const cells = (r: HTMLElement) => [...r.querySelectorAll('td')].map((c) => c.textContent);

    // Provider: the bold label, the <Mono> name, the egress line.
    expect(q('b', ollama)!.textContent).toBe('Ollama on the NAS');
    expect(q('code', ollama)!.textContent).toBe('ollama');
    expect(cells(ollama)[0]).toContain(
      'What people send on the AI page, and what their apps return to it, goes to Ollama on the NAS.'
    );
    // Kind: the API's label and the base URL; Models; Credentials with each secret's status.
    expect(cells(ollama)[1]).toBe('OpenAI-compatible (Ollama, vLLM, LocalAI, OpenRouter, Mistral, …)http://nas.lan:11434/v1');
    expect(cells(ollama)[2]).toBe('llama3.3, qwen2.5-coder · also fetched');
    expect(cells(ollama)[3]).toBe('the secrets herekey: not set (Ollama needs none)');
    expect(cells(anthropic)[1]).toBe('Anthropic');
    expect(cells(anthropic)[2]).toBe('claude-sonnet-4-5');
    expect(cells(anthropic)[3]).toBe("each person's own keykey: set · updated 3 Dec 2026");

    // Used by: one line per use; the group links to people.<domain>.
    expect(cells(ollama)[4]).toBe('librechat (users_librechat, 6 people, running: a change restarts it)');
    const uses = [...anthropic.querySelectorAll('[data-ai-use]')].map((u) => u.textContent);
    expect(uses).toEqual([
      'librechat (users_librechat, 6 people, running: a change restarts it)',
      'openwebui-kids (no access group, people unknown)',
    ]);
    const group = within(ollama).getByRole('link', { name: 'users_librechat' });
    expect(group.getAttribute('href')).toBe('https://people.example.test/groups/?name=users_librechat');

    // The actions: Edit… visible, Delete… in ⋯; Add in the head.
    const edit = q<HTMLButtonElement>('[data-ai-prov-edit="ollama"]', card)!;
    expect(edit.textContent).toBe('Edit…');
    fireEvent.click(edit);
    expect(onEdit).toHaveBeenCalledWith(PROVIDERS[0]);
    expect(within(ollama).getByRole('button', { name: 'More actions for ollama' })).toBeTruthy();
    const add = q<HTMLButtonElement>('[data-ai-prov-add]', card)!;
    expect(add.textContent).toBe('Add a model provider…');
    await waitFor(() => expect(add.disabled).toBe(false));
    fireEvent.click(add);
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(q('#ai-providers-result', card)).not.toBeNull();
    expect(writes(sent)).toEqual([]);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('a re-render and a refetch keep the rows: the focused Edit… stays', async () => {
    stubWide(true);
    const { sent } = serveAI();
    const reads = () => sent.filter((s) => s.path === '/api/ai/providers').length;
    const bumper = { current: () => undefined as void };
    const bump = () => bumper.current();
    const onEdit = vi.fn();
    function Rerendering() {
      const [n, setN] = React.useState(0);
      React.useEffect(() => {
        bumper.current = () => setN((x) => x + 1);
      }, []);
      return <Harness onEdit={onEdit} note={n ? <p>note {n}</p> : null} />;
    }
    const { client } = renderAI(<Rerendering />);
    await waitFor(() => expect(q('[data-ai-prov-edit="anthropic"]')).not.toBeNull());
    const edit = q<HTMLButtonElement>('[data-ai-prov-edit="anthropic"]')!;
    edit.focus();
    // The section re-renders (its sheet opens, a note shows).
    act(() => bump());
    await screen.findByText('note 1');
    expect(q('[data-ai-prov-edit="anthropic"]')).toBe(edit);
    // The list is read again with the same answer.
    const before = reads();
    await act(() => client.invalidateQueries({ queryKey: ['ai', 'providers'] }));
    act(() => bump());
    await screen.findByText('note 2');
    expect(reads()).toBe(before + 1);
    expect(edit.isConnected).toBe(true);
    expect(q('[data-ai-prov-edit="anthropic"]')).toBe(edit);
    expect(document.activeElement).toBe(edit);
  });

  it('the notes slot holds the note it is given', async () => {
    mount({}, { note: <p data-test-note="">No model provider azure.</p> });
    await screen.findByRole('region', { name: /Model providers/ });
    expect(q('#ai-providers-result [data-test-note]')!.textContent).toBe('No model provider azure.');
  });

  it('hostile labels are text', async () => {
    const hostile = provider('azure', HOSTILE, 'azure_openai', {
      used_by: [{ instance: 'librechat', group: '<b>g</b>', people: 1, restarts: false }],
    });
    const { container } = mount({ providers: [hostile] });
    await screen.findByText(HOSTILE);
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain(
      `What people send on the AI page, and what their apps return to it, goes to ${HOSTILE}.`
    );
    expect(within(container).getByRole('link', { name: '<b>g</b>' })).toBeTruthy();
    // The kind is missing from kinds: said, and Edit… is off.
    expect(container.textContent).toContain('Unknown kind azure_openai.');
    expect(q<HTMLButtonElement>('[data-ai-prov-edit="azure"]')!.disabled).toBe(true);
    cleanup();

    // The phone card too.
    const phone = mount({ providers: [hostile], wide: false });
    await screen.findByText(HOSTILE);
    expect(phone.container.querySelector('img')).toBeNull();
    expect(phone.container.textContent).toContain(`What people send on the AI page goes to ${HOSTILE}.`);
  });

  it('phone cards keep Edit and Delete visible', async () => {
    const onEdit = vi.fn();
    const { container } = mount({ wide: false }, { onEdit });
    await screen.findByText('Ollama on the NAS');
    expect(container.querySelector('table')).toBeNull();
    const cards = [...container.querySelectorAll<HTMLElement>('[data-ai-providers] [data-ai-provider]')];
    expect(cards.map((c) => c.getAttribute('data-ai-provider'))).toEqual(['ollama', 'anthropic']);
    const [ollama, anthropic] = cards as [HTMLElement, HTMLElement];
    const lines = (c: HTMLElement) => [...c.querySelectorAll('[data-ai-line]')].map((l) => l.textContent);
    expect(lines(ollama)).toEqual([
      'Ollama on the NAS ollama',
      'OpenAI-compatible (Ollama, vLLM, LocalAI, OpenRouter, Mistral, …) · http://nas.lan:11434/v1',
      'Models: llama3.3, qwen2.5-coder · also fetched',
      'Credentials: the secrets here · key: not set (Ollama needs none)',
      'Used by: librechat',
      'What people send on the AI page goes to Ollama on the NAS.',
    ]);
    expect(lines(anthropic)[4]).toBe('Used by: librechat, openwebui-kids');
    for (const c of cards) {
      const name = c.getAttribute('data-ai-provider')!;
      const edit = within(c).getByRole('button', { name: 'Edit…' });
      const del = within(c).getByRole('button', { name: `Delete ${name}` });
      expect(edit.getAttribute('data-ai-prov-edit')).toBe(name);
      expect(del.getAttribute('data-ai-prov-del')).toBe(name);
      for (const b of [edit, del]) expect(b.className).toContain('min-h-[var(--pc-touch)]');
      expect(del.className).toContain('min-w-[var(--pc-touch)]');
    }
    fireEvent.click(within(ollama).getByRole('button', { name: 'Edit…' }));
    expect(onEdit).toHaveBeenCalledWith(PROVIDERS[0]);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('empty state words', async () => {
    const onAdd = vi.fn();
    const { container } = mount({ providers: [] }, { onAdd });
    await screen.findByText(PROVIDERS_EMPTY);
    expect(PROVIDERS_EMPTY).toBe(
      'No model provider yet. An AI page without one shows “No model provider configured; ask your administrator”.'
    );
    expect(container.querySelector('[data-ai-provider]')).toBeNull();
    const add = q<HTMLButtonElement>('[data-ai-prov-add]')!;
    await waitFor(() => expect(add.disabled).toBe(false));
    fireEvent.click(add);
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('a load error in the card, with Try again', async () => {
    stubWide(true);
    let calls = 0;
    serveAI({
      'GET /api/ai/providers': () => (++calls === 1 ? json({ error: 'providers file unreadable' }, 500) : json({ providers: PROVIDERS, kinds: KINDS })),
    });
    const { container } = renderAI(<Harness />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain("The model providers couldn't be loaded: 500 providers file unreadable.");
    expect(q('#ai-providers')!.contains(alert)).toBe(true);
    expect(q('[data-ai-prov-add]')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    await screen.findByText('Ollama on the NAS');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('impersonation: Add and Delete off with the reason; Edit… still opens', async () => {
    const onEdit = vi.fn();
    const { container, sent } = mount({ impersonating: true, wide: false }, { onEdit });
    await screen.findByText('Ollama on the NAS');
    const add = q<HTMLButtonElement>('[data-ai-prov-add]')!;
    await waitFor(() => expect(add.disabled).toBe(true));
    const del = q<HTMLButtonElement>('[data-ai-prov-del="ollama"]')!;
    expect(del.disabled).toBe(true);
    expect(container.textContent).toContain(READ_ONLY_REASON);
    fireEvent.click(del);
    const edit = q<HTMLButtonElement>('[data-ai-prov-edit="ollama"]')!;
    expect(edit.disabled).toBe(false);
    fireEvent.click(edit);
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(writes(sent)).toEqual([]);
  });
});
