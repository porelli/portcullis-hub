import { describe, it, expect } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { Sheet, SheetContent, SheetTitle, SheetDescription } from './sheet';

describe('Sheet', () => {
  it('renders when open', async () => {
    render(
      <Sheet open={true}>
        <SheetContent>
          <SheetTitle>Test Sheet</SheetTitle>
          <SheetDescription>Description</SheetDescription>
        </SheetContent>
      </Sheet>
    );

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });
  });

  it('close button has a 44 px (--pc-touch) hit target', async () => {
    render(
      <Sheet open={true}>
        <SheetContent>
          <SheetTitle>Test Sheet</SheetTitle>
          <SheetDescription>Description</SheetDescription>
        </SheetContent>
      </Sheet>
    );

    const closeButton = await screen.findByRole('button', { name: 'Close' });
    expect(closeButton.style.minWidth).toBe('var(--pc-touch)');
    expect(closeButton.style.minHeight).toBe('var(--pc-touch)');
  });

  it('meets accessibility standards', async () => {
    render(
      <Sheet open={true}>
        <SheetContent>
          <SheetTitle>Test Sheet</SheetTitle>
          <SheetDescription>Description</SheetDescription>
        </SheetContent>
      </Sheet>
    );

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    const results = await axe(document.body, {
      rules: {
        'color-contrast': { enabled: false },
      },
    });
    expect(results.violations).toEqual([]);
  });
});
