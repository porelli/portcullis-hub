/**
 * Plan 7e Task 6: the provider sheet (was index.html #ai-modal,
 * openProviderDialog): its ids and hooks, only the offered kinds, the live
 * egress note, no offered kind, the edit's restart note, every secret
 * input emptied on close and pagehide, the focus back to the opener, and
 * impersonation (ruling R7).
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import type { ProviderKindView, ProviderView } from '@portcullis/api';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { ADD_SUB, ADD_TITLE, KIND_HINT_ADD, KIND_HINT_EDIT, NAME_HINT, NO_KIND_NOTE } from './provider-sheet';
import {
  AZURE_KIND,
  BEDROCK_KIND,
  KINDS,
  KEY_SET_AT,
  LITELLM_KIND,
  PROVIDERS,
  SheetHarness,
  provider,
  renderAI,
  serveAI,
  sheetForm,
  writes,
} from './test-helpers';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const $ = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);

function mount(
  opts: { kinds?: ProviderKindView[]; providers?: ProviderView[]; impersonating?: boolean; wide?: boolean } = {},
  props: Parameters<typeof SheetHarness>[0] = {}
) {
  stubWide(opts.wide ?? true);
  const served = serveAI(
    {
      'GET /api/ai/providers': () =>
        json({ providers: opts.providers ?? PROVIDERS, kinds: opts.kinds ?? [AZURE_KIND, ...KINDS, LITELLM_KIND] }),
    },
    { impersonating: opts.impersonating }
  );
  return { ...renderAI(<SheetHarness {...props} />), ...served };
}

const HOSTILE = 'Azure <img src=x onerror=alert(1)>';

describe('<ProviderSheet>', () => {
  it('add: kinds from the API, ids and hooks', async () => {
    const { container, sent } = mount({ kinds: [AZURE_KIND, ...KINDS, LITELLM_KIND, { ...BEDROCK_KIND, offered: false }] });
    await waitFor(() => expect($('#ai-modal')).not.toBeNull());
    const modal = $('#ai-modal')!;
    expect(modal.getAttribute('role')).toBe('dialog');
    expect($('#ai-modal-box')!.closest('#ai-modal')).toBe(modal);
    expect($('#ai-modal-title')!.textContent).toBe(ADD_TITLE);
    expect(ADD_TITLE).toBe('Add a model provider');
    expect(screen.getByRole('dialog', { name: ADD_TITLE })).toBe(modal);
    expect(modal.textContent).toContain(ADD_SUB);
    expect(ADD_SUB).toBe('Settings → AI → Model providers');
    // The × and Cancel both close.
    const closers = [...modal.querySelectorAll('[data-ai-modal-close]')].map((b) => b.textContent);
    expect(closers).toEqual(['Cancel', 'Close']);
    expect(within(modal).getByRole('button', { name: 'Close' }).hasAttribute('data-ai-modal-close')).toBe(true);

    const form = sheetForm()!;
    expect(form.getAttribute('data-mode')).toBe('add');
    expect(form.hasAttribute('data-name')).toBe(false);
    expect(form.getAttribute('autocomplete')).toBe('off');
    // Only the offered kinds, by their API labels; Azure first.
    const kind = $<HTMLSelectElement>('#ai-prov-kind')!;
    expect([...kind.options].map((o) => o.textContent)).toEqual([
      'Azure OpenAI',
      'OpenAI-compatible (Ollama, vLLM, LocalAI, OpenRouter, Mistral, …)',
      'Anthropic',
      'LiteLLM (installed here)',
    ]);
    expect(kind.disabled).toBe(false);
    expect(document.getElementById(kind.getAttribute('aria-describedby')!)!.textContent).toBe(KIND_HINT_ADD);
    const name = $<HTMLInputElement>('#ai-prov-name')!;
    expect(name.readOnly).toBe(false);
    expect(name.required).toBe(true);
    expect(name.getAttribute('pattern')).toBe('^[a-z][a-z0-9\\-]{0,30}$');
    expect(document.getElementById(name.getAttribute('aria-describedby')!)!.textContent).toBe(NAME_HINT);
    // The focus starts in Name.
    await waitFor(() => expect(document.activeElement).toBe(name));
    expect($('label[for="ai-prov-label"]')!.textContent).toBe('Label (shown to people)');
    expect($('[data-ai-kind-fields] #ai-prov-deployments')).not.toBeNull();

    // The egress note is live, amber for external; a hostile label is text.
    const egress = () => $('[data-ai-egress]')!;
    expect(egress().textContent).toBe('What people send on the AI page, and what their apps return to it, goes to this provider.');
    expect(egress().getAttribute('data-tone')).toBe('warn');
    fireEvent.change($('#ai-prov-label')!, { target: { value: HOSTILE } });
    expect(egress().textContent).toBe(`What people send on the AI page, and what their apps return to it, goes to ${HOSTILE}.`);
    expect(modal.querySelector('img')).toBeNull();

    // A kind change draws its fields again; self_hosted is info.
    fireEvent.change(kind, { target: { value: 'litellm' } });
    expect($('#ai-prov-instance')).not.toBeNull();
    expect($('#ai-prov-deployments')).toBeNull();
    expect(egress().getAttribute('data-tone')).toBe('info');
    expect($('#ai-prov-result')).not.toBeNull();
    expect(within(modal).getByRole('button', { name: 'Add provider' })).toBeTruthy();
    expect((await axe(container.ownerDocument.body, AXE_RULES)).violations).toEqual([]);
    expect(writes(sent)).toEqual([]);
  });

  it('no offered kind: the Marketplace note, Close only', async () => {
    mount({ kinds: KINDS.map((k) => ({ ...k, offered: false })) });
    await waitFor(() => expect($('#ai-modal')).not.toBeNull());
    const modal = $('#ai-modal')!;
    expect(modal.textContent).toContain(NO_KIND_NOTE);
    expect(NO_KIND_NOTE).toBe(
      'No installed AI page supports a model provider kind: install an AI page app (a template with an AI page, like LibreChat) first.'
    );
    const link = within(modal).getByRole('link', { name: 'Open the Marketplace' });
    expect(link.getAttribute('href')).toMatch(/^\/apps\/?\?view=marketplace$/);
    expect(sheetForm()).toBeNull();
    expect(within(modal).getAllByRole('button').map((b) => b.textContent)).toEqual(['Close', 'Close']);
    expect((await axe(document.body, AXE_RULES)).violations).toEqual([]);
    fireEvent.click(within(modal).getAllByRole('button')[0]!);
    await waitFor(() => expect($('#ai-modal')).toBeNull());
  });

  it('edit shows the restart note', async () => {
    const { sent } = mount({}, { name: 'ollama' });
    await waitFor(() => expect(sheetForm()).not.toBeNull());
    const form = sheetForm()!;
    expect(form.getAttribute('data-mode')).toBe('edit');
    expect(form.getAttribute('data-name')).toBe('ollama');
    expect($('#ai-modal-title')!.textContent).toBe('Edit ollama');
    expect($('#ai-modal')!.textContent).toContain('OpenAI-compatible (Ollama, vLLM, LocalAI, OpenRouter, Mistral, …)');
    const kind = $<HTMLSelectElement>('#ai-prov-kind')!;
    expect(kind.disabled).toBe(true);
    expect(document.getElementById(kind.getAttribute('aria-describedby')!)!.textContent).toBe(KIND_HINT_EDIT);
    expect($<HTMLInputElement>('#ai-prov-name')!.readOnly).toBe(true);
    expect($<HTMLInputElement>('#ai-prov-name')!.value).toBe('ollama');
    await waitFor(() => expect(document.activeElement).toBe($('#ai-prov-label')));
    expect($<HTMLInputElement>('[data-ai-field="base_url"]')!.value).toBe('http://nas.lan:11434/v1');
    expect($('label[for="ai-sec-key"]')!.textContent).toBe('API key key (optional: Ollama needs none)');
    expect($('[data-ai-egress]')!.textContent).toContain('goes to Ollama on the NAS.');
    expect($('[data-ai-prov-restarts]')!.textContent).toBe(
      'Saving a change restarts librechat (the AI page that selects it): it reads its providers and keys at start.'
    );
    expect($('[data-ai-prov-restarts] code')!.textContent).toBe('librechat');
    expect(screen.getByRole('button', { name: 'Save provider' })).toBeTruthy();
    expect((await axe(document.body, AXE_RULES)).violations).toEqual([]);
    expect(writes(sent)).toEqual([]);
    cleanup();

    // Two running AI pages: the plural words. None running: no note.
    const busy = provider('two', 'Two', 'anthropic', {
      secrets: { key: { set: true, updated_at: KEY_SET_AT } },
      used_by: [
        { instance: 'librechat', group: 'g', people: 1, restarts: true },
        { instance: 'openwebui', group: 'g', people: 1, restarts: true },
        { instance: 'quiet', group: 'g', people: 1, restarts: false },
      ],
    });
    const idle = provider('idle', 'Idle', 'anthropic', { used_by: [{ instance: 'quiet', group: 'g', people: 1, restarts: false }] });
    mount({ providers: [busy, idle] }, { name: 'two' });
    await waitFor(() => expect($('[data-ai-prov-restarts]')).not.toBeNull());
    expect($('[data-ai-prov-restarts]')!.textContent).toBe(
      'Saving a change restarts librechat, openwebui (the AI pages that select it): they read their providers and keys at start.'
    );
    cleanup();
    mount({ providers: [busy, idle] }, { name: 'idle' });
    await waitFor(() => expect(sheetForm()).not.toBeNull());
    expect($('[data-ai-prov-restarts]')).toBeNull();
  });

  it('closing empties every secret input; pagehide too', async () => {
    const onClose = vi.fn();
    mount({ kinds: [BEDROCK_KIND] }, { onClose });
    await waitFor(() => expect(sheetForm()).not.toBeNull());
    const a = $<HTMLInputElement>('#ai-sec-access_key_id')!;
    const b = $<HTMLInputElement>('#ai-sec-secret_access_key')!;
    const type = () => {
      fireEvent.change(a, { target: { value: 'AKIA-TYPED' } });
      fireEvent.change(b, { target: { value: 'wJalr-TYPED' } });
    };
    // pagehide: emptied, the sheet stays.
    type();
    window.dispatchEvent(new Event('pagehide'));
    expect([a.value, b.value]).toEqual(['', '']);
    expect($('#ai-modal')).not.toBeNull();

    // Esc: emptied, closed.
    type();
    fireEvent.keyDown(document.activeElement || document.body, { key: 'Escape' });
    await waitFor(() => expect($('#ai-modal')).toBeNull());
    expect([a.value, b.value]).toEqual(['', '']);
    expect(onClose).toHaveBeenCalledTimes(1);

    // Cancel and the × the same way.
    for (const which of ['Cancel', 'Close']) {
      fireEvent.click($('[data-test-opener]')!);
      await waitFor(() => expect(sheetForm()).not.toBeNull());
      const x = $<HTMLInputElement>('#ai-sec-access_key_id')!;
      fireEvent.change(x, { target: { value: 'AKIA-TYPED' } });
      const btn = [...document.querySelectorAll<HTMLElement>('[data-ai-modal-close]')].find((e) => e.textContent === which)!;
      fireEvent.click(btn);
      await waitFor(() => expect($('#ai-modal')).toBeNull());
      expect(x.value).toBe('');
    }
    // A kind change empties them too (the old kind's inputs go).
    cleanup();
    mount({ kinds: [BEDROCK_KIND, AZURE_KIND] });
    await waitFor(() => expect(sheetForm()).not.toBeNull());
    const c = $<HTMLInputElement>('#ai-sec-access_key_id')!;
    fireEvent.change(c, { target: { value: 'AKIA-TYPED' } });
    fireEvent.change($('#ai-prov-kind')!, { target: { value: 'azure_openai' } });
    expect(c.value).toBe('');
  });

  it('the focus goes back to the opener', async () => {
    mount({}, { name: 'ollama', open: false });
    const opener = await screen.findByRole('button', { name: 'Open the sheet' });
    opener.focus();
    fireEvent.click(opener);
    await waitFor(() => expect(document.activeElement).toBe($('#ai-prov-label')));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect($('#ai-modal')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it('impersonating: it opens to be read; Save and Clear it are off, nothing is sent', async () => {
    const { sent } = mount({ impersonating: true }, { name: 'anthropic' });
    await waitFor(() => expect(sheetForm()).not.toBeNull());
    const save = await screen.findByRole('button', { name: 'Save provider' });
    await waitFor(() => expect((save as HTMLButtonElement).disabled).toBe(true));
    expect($('#ai-modal')!.textContent).toContain(READ_ONLY_REASON);
    const clear = $<HTMLInputElement>('[data-ai-secret-clear="key"]')!;
    expect(clear.disabled).toBe(true);
    expect($<HTMLInputElement>('#ai-sec-key')!.disabled).toBe(true);
    // The definition reads as stored.
    expect($<HTMLInputElement>('#ai-prov-label')!.value).toBe('Anthropic');
    expect($('[data-ai-secret-status="key"]')!.textContent).toBe('set · updated 3 Dec 2026');
    // Even a forced submit sends nothing.
    fireEvent.submit(sheetForm()!);
    await new Promise((r) => setTimeout(r, 50));
    expect(writes(sent)).toEqual([]);
    // No request at all but reads (an unrouted one never reaches `sent`).
    const calls = vi.mocked(fetch).mock.calls.map(([req]) => (req as Request).method);
    expect(calls.filter((m) => m !== 'GET')).toEqual([]);
    expect($('#ai-modal')).not.toBeNull();
  });
});
