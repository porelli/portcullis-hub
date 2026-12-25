/**
 * 7.0's Servers placeholder (Plan 7f replaces this file with its own
 * tests): the old root, the sr-only section heading and "Built in Plan 7f";
 * it sets no status line.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { SectionStatusLine, SectionStatusProvider } from '../section-status';
import { ServersSection } from './servers';

afterEach(cleanup);

describe('<ServersSection> (placeholder)', () => {
  it('the old root and its placeholder', () => {
    const { container } = render(
      <SectionStatusProvider>
        <SectionStatusLine />
        <ServersSection query={new URLSearchParams()} />
      </SectionStatusProvider>
    );
    expect([...container.querySelectorAll('[id$="-root"]')].map((e) => e.id)).toEqual(['servers-root']);
    expect(screen.getByRole('heading', { level: 2, name: 'Servers' })).toBeTruthy();
    expect(container.querySelector('#servers-root h3')?.textContent).toBe('Built in Plan 7f');
    expect(container.querySelector('[data-settings-status]')?.textContent).toBe('Loading…');
  });
});
