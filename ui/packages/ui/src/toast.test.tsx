import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { toast } from './toast';
import { Toaster } from 'sonner';

describe('toast', () => {
  it('truncates error messages at 200 characters', async () => {
    const longMessage = 'a'.repeat(250);
    const logSpy = vi.spyOn(console, 'log');
    const errorSpy = vi.spyOn(console, 'error');
    const warnSpy = vi.spyOn(console, 'warn');
    const infoSpy = vi.spyOn(console, 'info');

    render(<Toaster />);

    toast.error(longMessage);

    await waitFor(() => {
      // Find the toast by its exact truncated content
      const toastElement = screen.getByText((content) => {
        return content === longMessage.slice(0, 200);
      });
      expect(toastElement).toBeInTheDocument();
    });

    // Verify the full message is not shown
    expect(screen.queryByText(longMessage)).not.toBeInTheDocument();

    // Should not log to console
    expect(logSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    expect(infoSpy).not.toHaveBeenCalled();

    logSpy.mockRestore();
    errorSpy.mockRestore();
    warnSpy.mockRestore();
    infoSpy.mockRestore();
  });

  it('does not truncate messages under 200 characters', async () => {
    const shortMessage = 'Short error message';

    render(<Toaster />);

    toast.error(shortMessage);

    await waitFor(() => {
      expect(screen.getByText(shortMessage)).toBeInTheDocument();
    });
  });

  it('meets accessibility standards', async () => {
    const { container } = render(<Toaster />);

    toast.error('Test error');

    await waitFor(() => {
      expect(screen.getByText('Test error')).toBeInTheDocument();
    });

    const results = await axe(container, {
      rules: {
        'color-contrast': { enabled: false },
      },
    });
    expect(results.violations).toEqual([]);
  });
});
