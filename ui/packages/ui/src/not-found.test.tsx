import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { NotFound } from './not-found';

describe('NotFound', () => {
  it('renders not found message', () => {
    render(<NotFound what="Page" />);
    expect(screen.getByText('Page not found')).toBeInTheDocument();
  });

  it('meets accessibility standards', async () => {
    const { container } = render(<NotFound what="Item" />);
    const results = await axe(container, {
      rules: {
        'color-contrast': { enabled: false },
      },
    });
    expect(results.violations).toEqual([]);
  });
});
