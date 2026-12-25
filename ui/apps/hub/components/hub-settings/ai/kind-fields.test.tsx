/**
 * Plan 7e Task 6: a kind's fields (was index.html aiKindFieldsHtml), all
 * from the API's kind view: azure's deployments, litellm's instance
 * picker, models, fetch, credentials and the secrets; a kind the UI
 * doesn't know.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import type { ProviderKindView } from '@portcullis/api';
import { AXE_RULES } from '../../../test/test-render';
import { CRED_ADMIN, CRED_PER_PERSON, FETCH_LABEL, INSTANCE_PICK, KindFields, SECRETS_NOTE, readProviderForm } from './kind-fields';
import { AZURE_KIND, KEY_SET_AT, LITELLM_KIND, provider, renderAI, serveAI } from './test-helpers';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const q = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel);
const labelOf = (id: string) => q(`label[for="${id}"]`)?.textContent;

describe('<KindFields>', () => {
  it('azure fields, deployments and the instance picker', async () => {
    serveAI();
    const azure = provider('azure-eu', 'Azure (EU)', 'azure_openai', {
      instance_name: 'pc-eu',
      api_version: '2024-10-21',
      deployments: { 'gpt4o-eu': 'gpt-4o' },
      models: { fetch: false, list: ['gpt-4o'] },
      credentials: 'per_person',
      secrets: { key: { set: true, updated_at: KEY_SET_AT } },
    });
    const { container, unmount } = renderAI(
      <form aria-label="azure">
        <KindFields kind={AZURE_KIND} provider={azure} errors={{ deployments: 'Line 2: write “deployment = model” (mini-eu gpt-4o-mini).' }} />
      </form>
    );
    await waitFor(() => expect(q('[data-ai-kind-fields]', container)).not.toBeNull());
    const root = q('[data-ai-kind-fields]', container)!;
    expect([...root.querySelectorAll('[data-ai-field]')].map((e) => [e.id, e.getAttribute('data-ai-field')])).toEqual([
      ['ai-prov-instance_name', 'instance_name'],
      ['ai-prov-api_version', 'api_version'],
      ['ai-prov-deployments', 'deployments'],
    ]);
    expect(q<HTMLInputElement>('#ai-prov-instance_name')!.value).toBe('pc-eu');
    expect(labelOf('ai-prov-instance_name')).toBe('Azure resource name (or a base URL)');
    const dep = q<HTMLTextAreaElement>('#ai-prov-deployments')!;
    expect(dep.tagName).toBe('TEXTAREA');
    expect(dep.value).toBe('gpt4o-eu = gpt-4o');
    // The parse error under its field.
    expect(dep.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(dep.getAttribute('aria-describedby')!)!.textContent).toBe(
      'Line 2: write “deployment = model” (mini-eu gpt-4o-mini).'
    );
    // Models, no fetch for azure, credentials.
    const models = q<HTMLTextAreaElement>('#ai-prov-models')!;
    expect(models.hasAttribute('data-ai-models')).toBe(true);
    expect(models.value).toBe('gpt-4o');
    expect(labelOf('ai-prov-models')).toBe('Models (one per line)');
    expect(q('[data-ai-fetch]', root)).toBeNull();
    const cred = q<HTMLSelectElement>('#ai-prov-cred')!;
    expect(cred.hasAttribute('data-ai-cred')).toBe(true);
    expect([...cred.options].map((o) => [o.value, o.textContent])).toEqual([
      ['admin', CRED_ADMIN],
      ['per_person', CRED_PER_PERSON],
    ]);
    expect(cred.value).toBe('per_person');
    // Secrets: the note, then each secret.
    expect(root.textContent).toContain(SECRETS_NOTE);
    expect(SECRETS_NOTE).toBe('Write-only: typed here, stored on the Hub, never shown again. Leave a field empty to keep it.');
    expect(q('#ai-sec-key', root)!.getAttribute('data-ai-secret')).toBe('key');
    // The form as read on submit: no secret in it.
    const read = readProviderForm(container.querySelector('form')!, AZURE_KIND);
    expect(read.fields).toEqual({ instance_name: 'pc-eu', api_version: '2024-10-21', deployments: 'gpt4o-eu = gpt-4o' });
    expect(JSON.stringify(read)).not.toContain('key');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    unmount();

    // litellm: the instance picker (value instance), with the provider's own instance though gone; the Hub's URL.
    const lite = provider('team', 'Team LiteLLM', 'litellm', {
      instance: 'litellm-old',
      base_url: 'http://litellm-old:4000/v1',
      models: { fetch: true },
    });
    const two = renderAI(
      <form aria-label="litellm">
        <KindFields kind={LITELLM_KIND} provider={lite} />
      </form>
    );
    await waitFor(() => expect(q('#ai-prov-instance', two.container)).not.toBeNull());
    const pick = q<HTMLSelectElement>('#ai-prov-instance', two.container)!;
    expect(pick.getAttribute('data-ai-field')).toBe('instance');
    expect([...pick.options].map((o) => o.textContent)).toEqual([INSTANCE_PICK, 'litellm', 'litellm-old']);
    expect(pick.value).toBe('litellm-old');
    expect(document.getElementById(pick.getAttribute('aria-describedby')!)!.textContent).toBe(
      'The Hub fills in its API URL: http://litellm-old:4000/v1 (never typed here). The key is a virtual key you create in LiteLLM with the models and budget you want.'
    );
    // base_url is never an input for litellm.
    expect(q('[data-ai-field="base_url"]', two.container)).toBeNull();
    const fetch = q<HTMLInputElement>('[data-ai-fetch]', two.container)!;
    expect(fetch.checked).toBe(true);
    expect(fetch.closest('label')!.textContent).toBe(FETCH_LABEL);
    expect(labelOf('ai-sec-key')).toBe('Virtual key key');
    expect((await axe(two.container, AXE_RULES)).violations).toEqual([]);
  });

  it('a kind unknown to the UI renders its fields from the API', async () => {
    serveAI();
    const odd: ProviderKindView = {
      kind: 'quantum_llm',
      label: 'Quantum LLM',
      egress: 'external',
      fetch: false,
      offered: true,
      fields: [
        { name: 'endpoint', label: 'Endpoint', secret: false, required: false, input: 'url', note: 'Your tenant URL.' },
        { name: 'token', label: 'Tenant token', secret: true, required: false, input: 'password', note: 'Only for paid plans' },
      ],
    };
    const { container } = renderAI(
      <form aria-label="odd">
        <KindFields kind={odd} />
      </form>
    );
    await waitFor(() => expect(q('#ai-prov-endpoint')).not.toBeNull());
    const ep = q<HTMLInputElement>('#ai-prov-endpoint')!;
    expect(ep.getAttribute('data-ai-field')).toBe('endpoint');
    expect(ep.getAttribute('placeholder')).toBe('https://…');
    expect(labelOf('ai-prov-endpoint')).toBe('Endpoint (optional)');
    expect(labelOf('ai-sec-token')).toBe('Tenant token token (optional: Only for paid plans)');
    expect(q('[data-ai-secret-status="token"]')!.textContent).toBe('not set');
    expect(container.querySelector('[data-ai-secret][value]')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });
});
