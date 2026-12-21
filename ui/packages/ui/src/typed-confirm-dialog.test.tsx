import { describe, it, expect } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { TypedConfirmProvider, typedConfirm } from './typed-confirm-dialog';

describe('TypedConfirmDialog', () => {
  it('has the required IDs', async () => {
    const user = userEvent.setup();

    render(
      <TypedConfirmProvider>
        <button onClick={() => typedConfirm({ expected: 'DELETE', title: 'Delete?', body: 'Type DELETE to confirm' })}>
          Trigger
        </button>
      </TypedConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Trigger' }));

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    expect(document.getElementById('cf-typed')).toBeInTheDocument();
    expect(document.getElementById('cf-approve')).toBeInTheDocument();
  });

  it('keeps confirm disabled until exact match', async () => {
    const user = userEvent.setup();

    render(
      <TypedConfirmProvider>
        <button onClick={() => typedConfirm({ expected: 'DELETE', title: 'Delete?', body: 'Type DELETE' })}>
          Trigger
        </button>
      </TypedConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Trigger' }));

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    const input = document.getElementById('cf-typed') as HTMLInputElement;
    const confirmBtn = document.getElementById('cf-approve') as HTMLButtonElement;

    expect(confirmBtn).toBeDisabled();

    await user.type(input, 'delete');
    expect(confirmBtn).toBeDisabled();

    await user.clear(input);
    await user.type(input, 'DELETE');
    expect(confirmBtn).not.toBeDisabled();
  });

  it('requires exact match including trailing spaces', async () => {
    const user = userEvent.setup();

    render(
      <TypedConfirmProvider>
        <button onClick={() => typedConfirm({ expected: 'DELETE', title: 'Delete?', body: 'Type DELETE' })}>
          Trigger
        </button>
      </TypedConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Trigger' }));

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    const input = document.getElementById('cf-typed') as HTMLInputElement;
    const confirmBtn = document.getElementById('cf-approve') as HTMLButtonElement;

    await user.type(input, 'DELETE ');
    expect(confirmBtn).toBeDisabled();
  });

  it('meets accessibility standards', async () => {
    const user = userEvent.setup();

    render(
      <TypedConfirmProvider>
        <button onClick={() => typedConfirm({ expected: 'DELETE', title: 'Delete?', body: 'Type DELETE' })}>
          Trigger
        </button>
      </TypedConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Trigger' }));

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    const results = await axe(document.body, {
      rules: {
        'color-contrast': { enabled: false }, // Disabled due to jsdom canvas limitations
      },
    });
    expect(results.violations).toEqual([]);
  });

  it('second typedConfirm resolves the first with false', async () => {
    const user = userEvent.setup();
    let result1: boolean | undefined;
    let result2: boolean | undefined;
    let triggerSecond: (() => void) | null = null;

    const TestComponent = () => {
      const handleFirst = async () => {
        result1 = await typedConfirm({ expected: 'ONE', title: 'First', body: 'Type ONE' });
      };
      triggerSecond = async () => {
        result2 = await typedConfirm({ expected: 'TWO', title: 'Second', body: 'Type TWO' });
      };
      return <button onClick={handleFirst}>First</button>;
    };

    render(
      <TypedConfirmProvider>
        <TestComponent />
      </TypedConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'First' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'First' })).toBeInTheDocument();
    });

    // The trigger is aria-hidden behind the modal, so open the second one programmatically.
    act(() => {
      triggerSecond!();
    });

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Second' })).toBeInTheDocument();
      expect(result1).toBe(false);
    });

    await user.type(document.getElementById('cf-typed') as HTMLInputElement, 'TWO');
    await user.click(document.getElementById('cf-approve') as HTMLButtonElement);

    await waitFor(() => {
      expect(result2).toBe(true);
    });
    expect(result1).toBe(false);
  });
});
