import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { Badge } from './badge';

describe('Badge', () => {
  it('renders with text', () => {
    const { container } = render(<Badge>Test</Badge>);
    expect(container.textContent).toBe('Test');
  });

  it('meets accessibility standards', async () => {
    const { container } = render(<Badge>Badge</Badge>);
    const results = await axe(container, {
      rules: {
        'color-contrast': { enabled: false },
      },
    });
    expect(results.violations).toEqual([]);
  });
});
