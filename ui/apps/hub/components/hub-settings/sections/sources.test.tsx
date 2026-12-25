/**
 * 7.0's Template sources placeholder (Plan 7g replaces this file with its
 * own tests): the old [data-sources-root], the sr-only section heading and
 * "Built in Plan 7g"; it sets no status line.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { SectionStatusLine, SectionStatusProvider } from '../section-status';
import { SourcesSection } from './sources';

afterEach(cleanup);

describe('<SourcesSection> (placeholder)', () => {
  it('the old root and its placeholder', () => {
    const { container } = render(
      <SectionStatusProvider>
        <SectionStatusLine />
        <SourcesSection query={new URLSearchParams()} />
      </SectionStatusProvider>
    );
    expect(container.querySelectorAll('[data-sources-root]')).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 2, name: 'Template sources' })).toBeTruthy();
    expect(container.querySelector('[data-sources-root] h3')?.textContent).toBe('Built in Plan 7g');
    expect(container.querySelector('[data-settings-status]')?.textContent).toBe('Loading…');
  });
});
