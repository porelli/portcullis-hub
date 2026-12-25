import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { EmptyState } from './empty-state';

describe('EmptyState', () => {
  it('renders with title', () => {
    render(<EmptyState title="No items" />);
    expect(screen.getByText('No items')).toBeInTheDocument();
  });

  it('the title is an h3 unless headingLevel says otherwise', () => {
    render(<EmptyState title="Three" />);
    expect(screen.getByRole('heading', { level: 3, name: 'Three' })).toBeInTheDocument();
    render(<EmptyState title="Two" headingLevel={2} />);
    expect(screen.getByRole('heading', { level: 2, name: 'Two' })).toBeInTheDocument();
  });

  it('meets accessibility standards', async () => {
    const { container } = render(<EmptyState title="Empty" />);
    const results = await axe(container, {
      rules: {
        'color-contrast': { enabled: false },
      },
    });
    expect(results.violations).toEqual([]);
  });
});
