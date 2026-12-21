import { describe, it, expect } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { ConfirmProvider, confirm } from './confirm-dialog';

describe('ConfirmDialog', () => {
  it('resolves false on Escape', async () => {
    const user = userEvent.setup();
    let result: boolean | undefined;

    const TestComponent = () => {
      const handleClick = async () => {
        result = await confirm({ title: 'Delete?', body: 'Are you sure?' });
      };
      return <button onClick={handleClick}>Trigger</button>;
    };

    render(
      <ConfirmProvider>
        <TestComponent />
      </ConfirmProvider>
    );

    const trigger = screen.getByRole('button', { name: 'Trigger' });
    await user.click(trigger);

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    await user.keyboard('{Escape}');

    await waitFor(() => {
      expect(result).toBe(false);
    });
  });

  it('resolves false on overlay click', async () => {
    const user = userEvent.setup();
    let result: boolean | undefined;

    const TestComponent = () => {
      const handleClick = async () => {
        result = await confirm({ title: 'Delete?', body: 'Are you sure?' });
      };
      return <button onClick={handleClick}>Trigger</button>;
    };

    render(
      <ConfirmProvider>
        <TestComponent />
      </ConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Trigger' }));

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    // Click the overlay (the fixed inset element with data-state=open)
    const overlay = document.querySelector('[data-state="open"].fixed.inset-0');
    expect(overlay).toBeInTheDocument();
    await user.click(overlay!);

    await waitFor(() => {
      expect(result).toBe(false);
    });
  });

  it('resolves true on confirm', async () => {
    const user = userEvent.setup();
    let result: boolean | undefined;

    const TestComponent = () => {
      const handleClick = async () => {
        result = await confirm({ title: 'Delete?', body: 'Are you sure?', confirmLabel: 'Delete' });
      };
      return <button onClick={handleClick}>Trigger</button>;
    };

    render(
      <ConfirmProvider>
        <TestComponent />
      </ConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Trigger' }));

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    const confirmButton = screen.getByRole('button', { name: 'Delete' });
    await user.click(confirmButton);

    await waitFor(() => {
      expect(result).toBe(true);
    });
  });

  it('meets accessibility standards', async () => {
    const user = userEvent.setup();

    const { container } = render(
      <ConfirmProvider>
        <button onClick={() => confirm({ title: 'Delete?', body: 'Are you sure?' })}>
          Trigger
        </button>
      </ConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Trigger' }));

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    const results = await axe(container, {
      rules: {
        'color-contrast': { enabled: false }, // Disabled due to jsdom canvas limitations
      },
    });
    expect(results.violations).toEqual([]);
  });
});
