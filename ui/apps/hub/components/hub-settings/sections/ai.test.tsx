/**
 * 7.0's AI placeholder (Plan 7e replaces this file with its own tests): the
 * old root, the sr-only section heading and "Built in Plan 7e"; it sets no
 * status line.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { SectionStatusLine, SectionStatusProvider } from '../section-status';
import { AiSection } from './ai';

afterEach(cleanup);

describe('<AiSection> (placeholder)', () => {
  it('the old root and its placeholder', () => {
    const { container } = render(
      <SectionStatusProvider>
        <SectionStatusLine />
        <AiSection query={new URLSearchParams()} />
      </SectionStatusProvider>
    );
    expect([...container.querySelectorAll('[id$="-root"]')].map((e) => e.id)).toEqual(['ai-root']);
    expect(screen.getByRole('heading', { level: 2, name: 'AI' })).toBeTruthy();
    expect(container.querySelector('#ai-root h3')?.textContent).toBe('Built in Plan 7e');
    expect(container.querySelector('[data-settings-status]')?.textContent).toBe('Loading…');
  });
});
