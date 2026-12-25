/**
 * 7.0's Network placeholder (Plan 7b replaces this file with its own tests):
 * the old roots in order, the sr-only section heading and "Built in Plan
 * 7b"; it sets no status line.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { SectionStatusLine, SectionStatusProvider } from '../section-status';
import { NetworkSection } from './network';

afterEach(cleanup);

describe('<NetworkSection> (placeholder)', () => {
  it('the old roots and the placeholder', () => {
    const { container } = render(
      <SectionStatusProvider>
        <SectionStatusLine />
        <NetworkSection query={new URLSearchParams()} />
      </SectionStatusProvider>
    );
    expect([...container.querySelectorAll('[id$="-root"]')].map((e) => e.id)).toEqual([
      'domains-root',
      'localnets-root',
      'vpn-settings-root',
    ]);
    expect(screen.getByRole('heading', { level: 2, name: 'Network' })).toBeTruthy();
    expect(container.querySelector('#domains-root h3')?.textContent).toBe('Built in Plan 7b');
    expect(container.querySelector('[data-settings-status]')?.textContent).toBe('Loading…');
  });
});
