/**
 * The Mail section file (Plan 7d): the registry's MailSection renders the
 * old root #mail-settings-root and nothing else at the top; what it draws
 * inside is ../mail/mail-section.test.tsx's.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { SectionStatusLine, SectionStatusProvider } from '../section-status';
import { newQueryClient } from '../../../../../packages/ui/test/session-fixture';
import { MailSection } from './mail';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('<MailSection> (the section file)', () => {
  it('the old root, holding the section, while it loads', () => {
    // The reads never answer: only the loading state.
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(() => {}))
    );
    const { container } = render(
      <QueryClientProvider client={newQueryClient()}>
        <SectionStatusProvider>
          <SectionStatusLine />
          <MailSection query={new URLSearchParams()} />
        </SectionStatusProvider>
      </QueryClientProvider>
    );
    expect([...container.querySelectorAll('[id$="-root"]')].map((e) => e.id)).toEqual(['mail-settings-root']);
    const root = container.querySelector('#mail-settings-root')!;
    expect(root.parentElement).toBe(container);
    expect(root.querySelector('[data-mail-loading]')).not.toBeNull();
    expect(root.querySelector('h3')).toBeNull();
    expect(container.querySelector('[data-settings-status]')?.textContent).toBe('Loading…');
  });
});
