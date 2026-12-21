import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { Mono } from './mono';

describe('Mono', () => {
  it('renders monospace text', () => {
    render(<Mono>v1.0.0</Mono>);
    expect(screen.getByText('v1.0.0')).toBeInTheDocument();
  });

  it('meets accessibility standards', async () => {
    const { container } = render(<Mono>code</Mono>);
    const results = await axe(container, {
      rules: {
        'color-contrast': { enabled: false },
      },
    });
    expect(results.violations).toEqual([]);
  });
});
