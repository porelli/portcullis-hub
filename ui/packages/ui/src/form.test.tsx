import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { FormField, FormLabel, FormDescription, FormMessage } from './form';

describe('Form', () => {
  it('renders form field', () => {
    const { container } = render(
      <FormField>
        <FormLabel>Test Label</FormLabel>
        <FormDescription>Description</FormDescription>
        <FormMessage>Error message</FormMessage>
      </FormField>
    );
    expect(container.textContent).toContain('Test Label');
  });

  it('meets accessibility standards', async () => {
    const { container } = render(
      <FormField>
        <FormLabel>Test Label</FormLabel>
      </FormField>
    );
    const results = await axe(container, {
      rules: {
        'color-contrast': { enabled: false },
      },
    });
    expect(results.violations).toEqual([]);
  });
});
