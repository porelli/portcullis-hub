/**
 * Plan 7e Task 6: the provider sheet's save (was index.html
 * submitProvider), step for step: the definition, then each secret on its
 * own PUT, the inputs emptied before anything is sent; one secret failing
 * (Review Focus 1); the definition refused or not parsed (Review Focus 2).
 * No secret value is left in the DOM, the TanStack caches or any body but
 * its own PUT.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { QueryClient } from '@tanstack/react-query';
import { axe } from 'vitest-axe';
import type { ProviderKindView, ProviderView } from '@portcullis/api';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { json, type Route } from '../../../../../packages/ui/test/session-fixture';
import { NOTHING_SAVED, TYPE_AGAIN, useProviderSubmit } from './use-provider-submit';
import {
  AZURE_KIND,
  BEDROCK_KIND,
  KINDS,
  KEY_SET_AT,
  PROVIDERS,
  SheetHarness,
  provider,
  refusal,
  renderAI,
  serveAI,
  sheetForm,
  writes,
  type Sent,
} from './test-helpers';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const $ = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const type = (sel: string, value: string) => fireEvent.change($(sel)!, { target: { value } });
/** Every request but the reads, routed or not ("METHOD path"). */
const nonGets = () =>
  vi
    .mocked(fetch)
    .mock.calls.map(([req]) => req as Request)
    .filter((r) => r.method !== 'GET')
    .map((r) => `${r.method} ${new URL(r.url).pathname}`);
const submit = () => fireEvent.click(screen.getByRole('button', { name: /^(Add|Save) provider$/ }));

const AWS = provider('aws', 'Bedrock (EU)', 'bedrock', {
  region: 'eu-west-1',
  secrets: { access_key_id: { set: true, updated_at: KEY_SET_AT }, secret_access_key: { set: true, updated_at: KEY_SET_AT } },
  used_by: [{ instance: 'librechat', group: 'users_librechat', people: 6, restarts: true }],
});

function mount(
  routes: Record<string, Route>,
  opts: { kinds?: ProviderKindView[]; providers?: ProviderView[]; name?: string } = {}
) {
  stubWide(true);
  let reads = 0;
  const served = serveAI({
    'GET /api/ai/providers': () => {
      reads++;
      return json({ providers: opts.providers ?? [...PROVIDERS, AWS], kinds: opts.kinds ?? [AZURE_KIND, ...KINDS, BEDROCK_KIND] });
    },
    ...routes,
  });
  return { ...renderAI(<SheetHarness name={opts.name} />), ...served, providerReads: () => reads };
}

/** Nothing anywhere holds the secret: no body but its own PUT, no cache, no DOM. */
async function noSecretLeft(secret: string, sent: Sent[], client: QueryClient, ownPuts: number) {
  const holding = sent.filter((s) => JSON.stringify(s.body ?? '').includes(secret));
  expect(holding).toHaveLength(ownPuts);
  for (const s of holding) expect(s.body).toEqual({ value: secret });
  await waitFor(() => {
    const mutations = client.getMutationCache().getAll();
    expect(JSON.stringify(mutations.map((m) => m.state))).not.toContain(secret);
  });
  expect(JSON.stringify(client.getQueryCache().getAll().map((q) => q.state.data))).not.toContain(secret);
  expect(document.documentElement.outerHTML).not.toContain(secret);
  for (const i of document.querySelectorAll<HTMLInputElement>('input')) expect(i.value).not.toBe(secret);
  expect(window.location.href).not.toContain(secret);
}

describe('useProviderSubmit', () => {
  it('definition then each secret on its own PUT; inputs emptied at once', async () => {
    const SECRET = 'sk-azure-0123456789';
    const atPost: string[] = [];
    const { sent, client } = mount({
      'POST /api/ai/providers': async (req) => {
        atPost.push(($<HTMLInputElement>('#ai-sec-key') || { value: 'gone' }).value);
        const body = await req.clone().json();
        return json({ provider: provider(body.name, body.label, body.kind, { secrets: { key: { set: false } } }) }, 201);
      },
      'PUT /api/ai/providers/azure-eu/secrets/key': () => json({ set: true, updated_at: KEY_SET_AT, restarts: [] }),
    });
    await waitFor(() => expect(sheetForm()).not.toBeNull());
    type('#ai-prov-name', 'azure-eu');
    type('#ai-prov-label', 'Azure (EU)');
    type('#ai-prov-instance_name', 'pc-eu');
    type('#ai-prov-api_version', '2024-10-21');
    type('#ai-prov-deployments', 'gpt4o-eu = gpt-4o\n\nmini-eu = gpt-4o-mini');
    type('#ai-prov-models', 'gpt-4o\n');
    type('#ai-sec-key', SECRET);
    submit();
    // Emptied at once, before the first request.
    expect($<HTMLInputElement>('#ai-sec-key')!.value).toBe('');
    await screen.findByText('Model provider azure-eu saved.');
    await waitFor(() => expect($('#ai-modal')).toBeNull());
    expect(atPost).toEqual(['']);
    expect(writes(sent)).toEqual(['POST /api/ai/providers', 'PUT /api/ai/providers/azure-eu/secrets/key']);
    const [def, sec] = sent.filter((s) => s.method !== 'GET');
    expect(def!.body).toEqual({
      name: 'azure-eu',
      label: 'Azure (EU)',
      kind: 'azure_openai',
      instance_name: 'pc-eu',
      api_version: '2024-10-21',
      deployments: { 'gpt4o-eu': 'gpt-4o', 'mini-eu': 'gpt-4o-mini' },
      models: { fetch: false, list: ['gpt-4o'] },
      credentials: 'admin',
    });
    expect(Object.keys(def!.body as object)).not.toContain('key');
    expect(sec!.body).toEqual({ value: SECRET });
    await noSecretLeft(SECRET, sent, client, 1);
    cleanup();

    // An edit with two secrets: one typed and also ticked to clear (typed wins), one cleared.
    const A = 'AKIA-0123456789';
    const two = mount(
      {
        'PUT /api/ai/providers/aws': () => json({ provider: AWS, restarts: ['librechat'] }),
        'PUT /api/ai/providers/aws/secrets/access_key_id': () => json({ set: true, updated_at: KEY_SET_AT, restarts: ['openwebui'] }),
        'PUT /api/ai/providers/aws/secrets/secret_access_key': () => json({ set: false, restarts: ['librechat'] }),
      },
      { name: 'aws' }
    );
    await waitFor(() => expect(sheetForm()).not.toBeNull());
    type('#ai-sec-access_key_id', A);
    fireEvent.click($('[data-ai-secret-clear="access_key_id"]')!);
    fireEvent.click($('[data-ai-secret-clear="secret_access_key"]')!);
    submit();
    expect($<HTMLInputElement>('#ai-sec-access_key_id')!.value).toBe('');
    await screen.findByText('Model provider aws saved. Restarting: librechat, openwebui.');
    expect(writes(two.sent)).toEqual([
      'PUT /api/ai/providers/aws',
      'PUT /api/ai/providers/aws/secrets/access_key_id',
      'PUT /api/ai/providers/aws/secrets/secret_access_key',
    ]);
    const puts = two.sent.filter((s) => s.method === 'PUT');
    expect(puts[0]!.body).toEqual({
      name: 'aws',
      label: 'Bedrock (EU)',
      kind: 'bedrock',
      region: 'eu-west-1',
      models: { fetch: false, list: [] },
      credentials: 'admin',
    });
    expect(puts[1]!.body).toEqual({ value: A });
    expect(puts[2]!.body).toEqual({ clear: true });
    await noSecretLeft(A, two.sent, two.client, 1);
  });

  it('one secret fails: saved note, alert, field empty, sheet open', async () => {
    const SECRET = 'sk-ollama-' + 'x'.repeat(40);
    const { sent, client, container, providerReads } = mount(
      {
        'PUT /api/ai/providers/ollama': () => json({ provider: PROVIDERS[0], restarts: ['librechat'] }),
        'PUT /api/ai/providers/ollama/secrets/key': () => refusal(400, 'the key is longer than 4096 bytes'),
      },
      { name: 'ollama' }
    );
    await waitFor(() => expect(sheetForm()).not.toBeNull());
    const before = providerReads();
    type('#ai-sec-key', SECRET);
    submit();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('secret key: 400 the key is longer than 4096 bytes.');
    expect(alert.closest('#ai-prov-result')).not.toBeNull();
    expect($('[data-ai-prov-saved]')!.textContent).toBe('Provider saved. Restarting: librechat.');
    expect($('[data-ai-prov-again]')!.textContent).toBe('Type the failed secret again.');
    expect($<HTMLInputElement>('#ai-sec-key')!.value).toBe('');
    expect($('#ai-modal')).not.toBeNull();
    // The list was read again; no toast says it was saved.
    expect(providerReads()).toBeGreaterThan(before);
    expect(screen.queryByText(/Model provider ollama saved/)).toBeNull();
    expect(writes(sent)).toEqual(['PUT /api/ai/providers/ollama', 'PUT /api/ai/providers/ollama/secrets/key']);
    await noSecretLeft(SECRET, sent, client, 1);
    expect((await axe(container.ownerDocument.body, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // Two secrets, one works: its status in place; the other fails.
    const later = '2026-12-20T12:00:00Z';
    const fresh = provider('aws2', 'Bedrock', 'bedrock', { region: 'eu-west-1', secrets: { access_key_id: { set: false }, secret_access_key: { set: false } } });
    const two = mount(
      {
        'PUT /api/ai/providers/aws2': () => json({ provider: fresh, restarts: [] }),
        'PUT /api/ai/providers/aws2/secrets/access_key_id': () => json({ set: true, updated_at: later, restarts: [] }),
        'PUT /api/ai/providers/aws2/secrets/secret_access_key': () => refusal(400, 'not base64'),
      },
      { name: 'aws2', providers: [fresh] }
    );
    await waitFor(() => expect(sheetForm()).not.toBeNull());
    type('#ai-sec-access_key_id', 'AKIA-OK');
    type('#ai-sec-secret_access_key', 'BAD-SECRET');
    submit();
    expect((await screen.findByRole('alert')).textContent).toBe('secret secret_access_key: 400 not base64.');
    expect($('[data-ai-prov-saved]')!.textContent).toBe('Provider saved.');
    expect($('[data-ai-secret-status="access_key_id"]')!.textContent).toBe('set · updated 20 Dec 2026');
    expect($('[data-ai-secret-status="secret_access_key"]')!.textContent).toBe('not set');
    expect([$<HTMLInputElement>('#ai-sec-access_key_id')!.value, $<HTMLInputElement>('#ai-sec-secret_access_key')!.value]).toEqual(['', '']);
    await noSecretLeft('BAD-SECRET', two.sent, two.client, 1);
  });

  it('definition refused: nothing else sent, type the secrets again', async () => {
    const SECRET = 'sk-refused-123';
    const { sent, client } = mount(
      { 'PUT /api/ai/providers/ollama': () => refusal(400, 'base_url: must be an http(s) URL') },
      { name: 'ollama' }
    );
    await waitFor(() => expect(sheetForm()).not.toBeNull());
    type('[data-ai-field="base_url"]', 'ftp://nas');
    type('#ai-sec-key', SECRET);
    submit();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('base_url: must be an http(s) URL');
    expect($('[data-ai-prov-again]')!.textContent).toBe(NOTHING_SAVED);
    expect(NOTHING_SAVED).toBe('Nothing was saved; type the secrets again.');
    expect(writes(sent)).toEqual(['PUT /api/ai/providers/ollama']);
    expect(nonGets()).toEqual(['PUT /api/ai/providers/ollama']);
    expect($<HTMLInputElement>('#ai-sec-key')!.value).toBe('');
    expect($('#ai-modal')).not.toBeNull();
    await noSecretLeft(SECRET, sent, client, 0);
    cleanup();

    // A deployments parse error: caught before any request, under its field.
    const two = mount({});
    await waitFor(() => expect(sheetForm()).not.toBeNull());
    type('#ai-prov-name', 'azure-eu');
    type('#ai-prov-label', 'Azure (EU)');
    type('#ai-prov-instance_name', 'pc-eu');
    type('#ai-prov-api_version', '2024-10-21');
    type('#ai-prov-deployments', 'gpt4o-eu = gpt-4o\nmini-eu gpt-4o-mini');
    type('#ai-sec-key', SECRET);
    submit();
    const err = await screen.findByRole('alert');
    expect(err.textContent).toBe('Line 2: write “deployment = model” (mini-eu gpt-4o-mini).');
    expect($('#ai-prov-deployments')!.getAttribute('aria-describedby')).toBe(err.id);
    expect($('#ai-prov-result')!.textContent).toBe(TYPE_AGAIN);
    expect($<HTMLInputElement>('#ai-sec-key')!.value).toBe('');
    expect(writes(two.sent)).toEqual([]);
    expect(nonGets()).toEqual([]);
    await noSecretLeft(SECRET, two.sent, two.client, 0);
  });

  it('an add whose secret fails becomes the edit of the new provider', async () => {
    const { sent } = mount({
      'POST /api/ai/providers': async (req) => {
        const body = await req.clone().json();
        return json({ provider: provider(body.name, body.label, body.kind, { secrets: { key: { set: false } } }) }, 201);
      },
      'PUT /api/ai/providers/claude/secrets/key': () => refusal(400, 'too short'),
      'PUT /api/ai/providers/claude': () => json({ provider: provider('claude', 'Claude', 'anthropic'), restarts: [] }),
    });
    await waitFor(() => expect(sheetForm()).not.toBeNull());
    fireEvent.change($('#ai-prov-kind')!, { target: { value: 'anthropic' } });
    type('#ai-prov-name', 'claude');
    type('#ai-prov-label', 'Claude');
    type('#ai-sec-key', 'short');
    submit();
    await screen.findByRole('alert');
    expect(sheetForm()!.getAttribute('data-mode')).toBe('edit');
    expect(sheetForm()!.getAttribute('data-name')).toBe('claude');
    expect($('#ai-modal-title')!.textContent).toBe('Edit claude');
    // The next save is a PUT of the definition, not a second POST.
    type('#ai-sec-key', 'long-enough-key');
    fireEvent.click(screen.getByRole('button', { name: 'Save provider' }));
    await waitFor(() => expect(writes(sent)).toHaveLength(4));
    expect(writes(sent)).toEqual([
      'POST /api/ai/providers',
      'PUT /api/ai/providers/claude/secrets/key',
      'PUT /api/ai/providers/claude',
      'PUT /api/ai/providers/claude/secrets/key',
    ]);
  });

  it('while a save runs the secret inputs and Clear it are locked', async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((r) => (release = r));
    mount(
      {
        'PUT /api/ai/providers/aws': async () => {
          await held;
          return json({ provider: AWS, restarts: [] });
        },
        'PUT /api/ai/providers/aws/secrets/access_key_id': () => json({ set: true, updated_at: KEY_SET_AT, restarts: [] }),
      },
      { name: 'aws' }
    );
    await waitFor(() => expect(sheetForm()).not.toBeNull());
    type('#ai-sec-access_key_id', 'AKIA-LOCK');
    submit();
    const secretsOff = () =>
      [...document.querySelectorAll<HTMLInputElement>('[data-ai-secret], [data-ai-secret-clear]')].map((i) => i.disabled);
    await waitFor(() => expect(secretsOff()).toEqual([true, true, true, true]));
    // Locked, not read only: no impersonation reason on Clear it.
    expect($('[data-ai-secret-clear="access_key_id"]')!.closest('label')!.hasAttribute('title')).toBe(false);
    release();
    await screen.findByText('Model provider aws saved.');
  });

  it('a throw after the definition saved is not "Nothing was saved"', async () => {
    const boom = new Error('onDefinition broke');
    let result: Promise<unknown> | undefined;
    function Probe() {
      const { submit: run } = useProviderSubmit();
      return (
        <form
          aria-label="probe"
          onSubmit={(e) => {
            e.preventDefault();
            result = run(e.currentTarget, {
              kind: KINDS[1]!,
              onDefinition: () => {
                throw boom;
              },
            }).then(
              (outcome) => ({ outcome }),
              (err: unknown) => ({ err })
            );
          }}
        >
          <input id="ai-prov-name" defaultValue="claude" aria-label="name" />
          <input id="ai-prov-label" defaultValue="Claude" aria-label="label" />
          <input type="password" data-ai-secret="key" aria-label="key" />
          <button type="submit">Go</button>
        </form>
      );
    }
    stubWide(true);
    serveAI({
      'POST /api/ai/providers': async (req) => {
        const body = await req.clone().json();
        return json({ provider: provider(body.name, body.label, body.kind) }, 201);
      },
    });
    renderAI(<Probe />);
    const go = await screen.findByRole('button', { name: 'Go' });
    fireEvent.change(screen.getByLabelText('key'), { target: { value: 'sk-probe' } });
    fireEvent.click(go);
    await waitFor(() => expect(result).toBeDefined());
    // It throws through; it never resolves "refused" (Nothing was saved).
    expect(await result).toEqual({ err: boom });
    expect((screen.getByLabelText('key') as HTMLInputElement).value).toBe('');
  });
});
