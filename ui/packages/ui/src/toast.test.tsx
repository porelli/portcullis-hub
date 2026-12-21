import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { toast } from './toast';
import { Toaster } from 'sonner';

describe('toast', () => {
  it('truncates error messages at 200 characters', async () => {
    const longMessage = 'a'.repeat(250);
    const spy = vi.spyOn(console, 'log');

    render(<Toaster />);

    toast.error(longMessage);

    await waitFor(() => {
      const toastElement = screen.queryByText(longMessage.slice(0, 200), { exact: false });
      expect(toastElement).toBeInTheDocument();
    });

    // Should not log to console
    expect(spy).not.toHaveBeenCalled();

    spy.mockRestore();
  });

  it('does not truncate messages under 200 characters', async () => {
    const shortMessage = 'Short error message';

    render(<Toaster />);

    toast.error(shortMessage);

    await waitFor(() => {
      expect(screen.getByText(shortMessage)).toBeInTheDocument();
    });
  });
});
