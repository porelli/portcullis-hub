import { describe, it, expect } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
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

  it('second confirm resolves first with false', async () => {
    const user = userEvent.setup();
    let result1: boolean | undefined;
    let result2: boolean | undefined;
    let triggerSecond: (() => void) | null = null;

    const TestComponent = () => {
      const handleFirst = async () => {
        result1 = await confirm({ title: 'First', body: 'First dialog' });
      };
      const handleSecond = async () => {
        result2 = await confirm({ title: 'Second', body: 'Second dialog' });
      };
      // Expose second handler for programmatic trigger
      triggerSecond = handleSecond;
      return (
        <>
          <button onClick={handleFirst}>First</button>
        </>
      );
    };

    render(
      <ConfirmProvider>
        <TestComponent />
      </ConfirmProvider>
    );

    // Open first dialog
    await user.click(screen.getByRole('button', { name: 'First' }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'First' })).toBeInTheDocument();
    });

    // Trigger second dialog programmatically (button would be aria-hidden)
    act(() => {
      triggerSecond!();
    });

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Second' })).toBeInTheDocument();
      // First should have resolved to false
      expect(result1).toBe(false);
    });

    // Confirm second dialog
    await user.click(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() => {
      expect(result2).toBe(true);
    });
  });

  it('dialog close button has touch target', async () => {
    const user = userEvent.setup();
    render(
      <ConfirmProvider>
        <button onClick={() => confirm({ title: 'Test', body: 'Body' })}>Trigger</button>
      </ConfirmProvider>
    );

    // Open the dialog
    await user.click(screen.getByRole('button', { name: 'Trigger' }));

    // Wait for dialog to appear and check close button
    await waitFor(() => {
      const closeButton = screen.getByRole('button', { name: 'Close' });
      expect(closeButton).toBeInTheDocument();
      if (closeButton instanceof HTMLElement) {
        expect(closeButton.style.minWidth).toBe('var(--pc-touch)');
        expect(closeButton.style.minHeight).toBe('var(--pc-touch)');
      }
    });
  });
