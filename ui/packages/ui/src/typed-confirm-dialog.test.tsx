import { describe, it, expect } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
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

    const { container } = render(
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

    const results = await axe(container, {
      rules: {
        'color-contrast': { enabled: false }, // Disabled due to jsdom canvas limitations
      },
    });
    expect(results.violations).toEqual([]);
  });
});
