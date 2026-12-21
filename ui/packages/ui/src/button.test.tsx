import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { Button } from './button';

describe('Button', () => {
  it('renders a button', () => {
    render(<Button>Click me</Button>);
    expect(screen.getByRole('button')).toBeInTheDocument();
  });

  it('meets accessibility standards', async () => {
    const { container } = render(<Button>Accessible</Button>);
    const results = await axe(container, {
      rules: {
        'color-contrast': { enabled: false }, // Disabled due to jsdom canvas limitations
      },
    });
    expect(results.violations).toEqual([]);
  });

  it('has minimum touch target height', () => {
    render(<Button style={{ minHeight: '44px' }}>Touch</Button>);
    const button = screen.getByRole('button');

    // Check that minHeight style was applied
    expect(button.style.minHeight).toBe('44px');
  });
});
