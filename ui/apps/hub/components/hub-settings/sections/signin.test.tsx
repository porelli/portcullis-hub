/**
 * 7.0's Sign-in placeholder (Plan 7a replaces this file with its own tests):
 * the old root, the sr-only section heading and "Built in Plan 7a"; it sets
 * no status line.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { SectionStatusLine, SectionStatusProvider } from '../section-status';
import { SigninSection } from './signin';

afterEach(cleanup);

describe('<SigninSection> (placeholder)', () => {
  it('the old root and its placeholder', () => {
    const { container } = render(
      <SectionStatusProvider>
        <SectionStatusLine />
        <SigninSection query={new URLSearchParams()} />
      </SectionStatusProvider>
    );
    expect([...container.querySelectorAll('[id$="-root"]')].map((e) => e.id)).toEqual(['signin-root']);
    expect(screen.getByRole('heading', { level: 2, name: 'Sign-in' })).toBeTruthy();
    expect(container.querySelector('#signin-root h3')?.textContent).toBe('Built in Plan 7a');
    expect(container.querySelector('[data-settings-status]')?.textContent).toBe('Loading…');
  });
});
