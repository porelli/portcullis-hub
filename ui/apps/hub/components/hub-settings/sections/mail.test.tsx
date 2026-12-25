/**
 * 7.0's Mail placeholder (Plan 7d replaces this file with its own tests):
 * the old root, the sr-only section heading and "Built in Plan 7d"; it sets
 * no status line.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { SectionStatusLine, SectionStatusProvider } from '../section-status';
import { MailSection } from './mail';

afterEach(cleanup);

describe('<MailSection> (placeholder)', () => {
  it('the old root and its placeholder', () => {
    const { container } = render(
      <SectionStatusProvider>
        <SectionStatusLine />
        <MailSection query={new URLSearchParams()} />
      </SectionStatusProvider>
    );
    expect([...container.querySelectorAll('[id$="-root"]')].map((e) => e.id)).toEqual(['mail-settings-root']);
    expect(screen.getByRole('heading', { level: 2, name: 'Mail' })).toBeTruthy();
    expect(container.querySelector('#mail-settings-root h3')?.textContent).toBe('Built in Plan 7d');
    expect(container.querySelector('[data-settings-status]')?.textContent).toBe('Loading…');
  });
});
