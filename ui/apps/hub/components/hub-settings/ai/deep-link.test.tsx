/**
 * Plan 7e Task 6: the deep link ?provider=<p>&field=<f> (was index.html
 * openProviderSecretAt), Review Focus 3: an unknown provider, an unknown
 * field and a valid link, the pure answer and what the section does with
 * it; the URL becomes /settings/?section=ai in all three cases.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { AiSection } from '../sections/ai';
import { providerDeepLink } from './deep-link';
import { PROVIDERS, renderAI, serveAI, writes } from './test-helpers';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const qs = (s: string) => new URLSearchParams(s);

function mountAt(search: string) {
  stubWide(true);
  window.history.replaceState(null, '', '/settings/?' + search);
  const served = serveAI();
  return { ...renderAI(<AiSection query={qs(search)} />), ...served };
}

describe('providerDeepLink', () => {
  it('unknown provider, unknown field, valid link; the URL is replaced', async () => {
    expect(providerDeepLink(qs('section=ai'), PROVIDERS)).toEqual({});
    expect(providerDeepLink(qs('provider=ollama'), PROVIDERS)).toEqual({});
    expect(providerDeepLink(qs('provider=azure&field=key'), PROVIDERS)).toEqual({
      note: 'No model provider azure. It may have been deleted; the link came from your AI assistant.',
    });
    expect(providerDeepLink(qs('provider=ollama&field=x'), PROVIDERS)).toEqual({
      note: 'Model provider ollama has no secret field x.',
    });
    // An inherited name is not a field.
    expect(providerDeepLink(qs('provider=ollama&field=toString'), PROVIDERS).note).toBe(
      'Model provider ollama has no secret field toString.'
    );
    expect(providerDeepLink(qs('provider=ollama&field=key'), PROVIDERS)).toEqual({ open: { provider: 'ollama', field: 'key' } });

    // The section: an unknown provider's note in #ai-providers-result, no sheet.
    const a = mountAt('section=ai&provider=azure&field=key');
    const note = await screen.findByText('No model provider azure. It may have been deleted; the link came from your AI assistant.');
    expect(note.closest('#ai-providers-result')).not.toBeNull();
    expect(note.closest('[data-ai-link-note]')).not.toBeNull();
    expect(document.getElementById('ai-modal')).toBeNull();
    expect(window.location.pathname + window.location.search).toBe('/settings/?section=ai');
    expect((await axe(a.container, AXE_RULES)).violations).toEqual([]);
    expect(writes(a.sent)).toEqual([]);
    cleanup();

    // A known provider without that field.
    mountAt('section=ai&provider=ollama&field=x');
    await screen.findByText('Model provider ollama has no secret field x.');
    expect(document.getElementById('ai-modal')).toBeNull();
    expect(window.location.pathname + window.location.search).toBe('/settings/?section=ai');
    cleanup();

    // A valid link: that provider's sheet, the secret focused and flashed.
    mountAt('section=ai&provider=ollama&field=key');
    await waitFor(() => expect(document.getElementById('ai-modal')).not.toBeNull());
    expect(document.getElementById('ai-modal-title')!.textContent).toBe('Edit ollama');
    const input = document.getElementById('ai-sec-key')!;
    await waitFor(() => expect(document.activeElement).toBe(input));
    expect(input.closest('[data-ai-flash]')).not.toBeNull();
    expect(window.location.pathname + window.location.search).toBe('/settings/?section=ai');
    expect(document.getElementById('ai-providers-result')!.textContent).toBe('');
  });
});
