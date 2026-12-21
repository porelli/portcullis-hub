import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { Input } from './input';

describe('Input', () => {
  it('renders an input', () => {
    render(<Input placeholder="Test" />);
    expect(screen.getByPlaceholderText('Test')).toBeInTheDocument();
  });

  it('has minimum touch target height', () => {
    render(<Input />);
    const input = screen.getByRole('textbox');
    expect(input.style.minHeight).toBe('var(--pc-touch)');
  });

  it('meets accessibility standards', async () => {
    const { container } = render(<Input aria-label="Test input" />);
    const results = await axe(container, {
      rules: {
        'color-contrast': { enabled: false },
      },
    });
    expect(results.violations).toEqual([]);
  });
});
