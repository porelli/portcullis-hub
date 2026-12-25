/**
 * 7.0's Storage placeholder (Plan 7c replaces this file with its own tests):
 * the old root, the sr-only section heading and "Built in Plan 7c"; it sets
 * no status line.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { SectionStatusLine, SectionStatusProvider } from '../section-status';
import { StorageSection } from './storage';

afterEach(cleanup);

describe('<StorageSection> (placeholder)', () => {
  it('the old root and its placeholder', () => {
    const { container } = render(
      <SectionStatusProvider>
        <SectionStatusLine />
        <StorageSection query={new URLSearchParams()} />
      </SectionStatusProvider>
    );
    expect([...container.querySelectorAll('[id$="-root"]')].map((e) => e.id)).toEqual(['folders-root']);
    expect(screen.getByRole('heading', { level: 2, name: 'Storage' })).toBeTruthy();
    expect(container.querySelector('#folders-root h3')?.textContent).toBe('Built in Plan 7c');
    expect(container.querySelector('[data-settings-status]')?.textContent).toBe('Loading…');
  });
});
