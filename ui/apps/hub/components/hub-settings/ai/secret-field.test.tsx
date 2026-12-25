/**
 * Plan 7e Task 6: one write-only provider secret (was index.html
 * aiKindFieldsHtml's secret rows): a password input never pre-filled, its
 * status only, and "Clear it" when it is set.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { AXE_RULES } from '../../../test/test-render';
import { SecretField } from './secret-field';
import { KEY_SET_AT, renderAI, serveAI } from './test-helpers';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('<SecretField>', () => {
  it('password only, never pre-filled; status and clear', async () => {
    serveAI();
    const { container } = renderAI(
      <form aria-label="t">
        <SecretField field="key" label="API key" status={{ set: true, updated_at: KEY_SET_AT }} />
        <SecretField field="token" label="Token" optional note="Ollama needs none" status={{ set: false }} />
      </form>
    );
    await waitFor(() => expect(container.querySelector('#ai-sec-key')).not.toBeNull());
    const input = container.querySelector<HTMLInputElement>('#ai-sec-key')!;
    expect(input.getAttribute('type')).toBe('password');
    expect(input.getAttribute('data-ai-secret')).toBe('key');
    expect(input.getAttribute('autocomplete')).toBe('new-password');
    expect(input.getAttribute('spellcheck')).toBe('false');
    // No name: never part of a native form submission.
    expect(input.hasAttribute('name')).toBe(false);
    // Never pre-filled: no value attribute anywhere, the input is empty.
    expect(container.querySelector('[value]')).toBeNull();
    expect(input.value).toBe('');
    expect(screen.getByLabelText(/API key/)).toBe(input);
    expect(container.querySelector('label[for="ai-sec-key"]')!.textContent).toBe('API key key');
    expect(container.querySelector('label[for="ai-sec-token"]')!.textContent).toBe('Token token (optional: Ollama needs none)');

    await waitFor(() =>
      expect(container.querySelector('[data-ai-secret-status="key"]')!.textContent).toBe('set · updated 3 Dec 2026')
    );
    expect(container.querySelector('[data-ai-secret-status="token"]')!.textContent).toBe('not set');
    // Clear it: only for a set secret.
    const clear = container.querySelector<HTMLInputElement>('[data-ai-secret-clear="key"]')!;
    expect(clear.type).toBe('checkbox');
    expect(clear.closest('label')!.textContent).toBe('Clear it');
    expect(container.querySelector('[data-ai-secret-clear="token"]')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('read only: the input and Clear it are off', async () => {
    serveAI();
    const { container } = renderAI(<SecretField field="key" label="API key" status={{ set: true }} disabled />);
    await waitFor(() => expect(container.querySelector('#ai-sec-key')).not.toBeNull());
    expect(container.querySelector<HTMLInputElement>('#ai-sec-key')!.disabled).toBe(true);
    const clear = container.querySelector<HTMLInputElement>('[data-ai-secret-clear="key"]')!;
    expect(clear.disabled).toBe(true);
    expect(clear.closest('label')!.getAttribute('title')).toBe('Read-only while impersonating');
  });
});
