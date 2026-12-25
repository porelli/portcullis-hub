/**
 * 7.0's SSH placeholder (Plan 7g replaces this file with its own tests):
 * the old root, the sr-only section heading and "Built in Plan 7g"; it sets
 * no status line.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { SectionStatusLine, SectionStatusProvider } from '../section-status';
import { SshSection } from './ssh';

afterEach(cleanup);

describe('<SshSection> (placeholder)', () => {
  it('the old root and its placeholder', () => {
    const { container } = render(
      <SectionStatusProvider>
        <SectionStatusLine />
        <SshSection query={new URLSearchParams()} />
      </SectionStatusProvider>
    );
    expect([...container.querySelectorAll('[id$="-root"]')].map((e) => e.id)).toEqual(['ssh-settings-root']);
    expect(screen.getByRole('heading', { level: 2, name: 'SSH' })).toBeTruthy();
    expect(container.querySelector('#ssh-settings-root h3')?.textContent).toBe('Built in Plan 7g');
    expect(container.querySelector('[data-settings-status]')?.textContent).toBe('Loading…');
  });
});
