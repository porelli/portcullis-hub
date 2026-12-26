/**
 * Plan 7g: the Template sources section file: the old root
 * [data-sources-root], holding the Template sources card; the status
 * line from its reads.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { stubWide } from '../../../test/test-render';
import { found, renderSources, serveSources } from '../sources/test-helpers';
import { SectionStatusLine, SectionStatusProvider } from '../section-status';
import { SourcesSection } from './sources';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('<SourcesSection> (section file)', () => {
  it('the old root, holding the Template sources card', async () => {
    stubWide(true);
    serveSources();
    const { container } = renderSources(
      <SectionStatusProvider>
        <SectionStatusLine />
        <SourcesSection query={new URLSearchParams()} />
      </SectionStatusProvider>
    );
    const card = await screen.findByRole('region', { name: 'Template sources' });
    const roots = container.querySelectorAll('[data-sources-root]');
    expect(roots).toHaveLength(1);
    expect(roots[0]!.contains(card)).toBe(true);
    expect(roots[0]!.contains(await found('#sources-list'))).toBe(true);
    expect(screen.getByRole('heading', { level: 2, name: 'Template sources' })).toBeTruthy();
    await waitFor(() => expect(container.querySelector('[data-settings-status]')?.textContent).toMatch(/^2 template sources · last sync /));
  });
});
