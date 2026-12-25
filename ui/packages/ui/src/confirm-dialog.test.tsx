import { describe, it, expect, vi } from 'vitest';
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

    render(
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

    const results = await axe(document.body, {
      rules: {
        'color-contrast': { enabled: false }, // Disabled due to jsdom canvas limitations
      },
    });
    expect(results.violations).toEqual([]);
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

  it('Cancel is focused on open', async () => {
    const user = userEvent.setup();
    render(
      <ConfirmProvider>
        <button onClick={() => confirm({ title: 'Test', body: 'Body' })}>Trigger</button>
      </ConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Trigger' }));

    await waitFor(() => {
      const cancelButton = screen.getByRole('button', { name: 'Cancel' });
      expect(cancelButton).toHaveFocus();
    });
  });

  it('onApprove runs inside the click', async () => {
    const user = userEvent.setup();
    let onApproveCalled = false;

    render(
      <ConfirmProvider>
        <button
          onClick={() =>
            confirm({
              title: 'Test',
              body: 'Body',
              onApprove: async () => {
                onApproveCalled = true;
              },
            })
          }
        >
          Trigger
        </button>
      </ConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Trigger' }));

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    const confirmButton = screen.getByRole('button', { name: 'Confirm' });

    // Use fireEvent to synchronously check that onApprove was called
    expect(onApproveCalled).toBe(false);
    act(() => {
      confirmButton.click();
    });

    // onApprove should have been called synchronously
    expect(onApproveCalled).toBe(true);
  });

  it('a rejected onApprove shows the message inline and keeps the dialog open', async () => {
    const user = userEvent.setup();

    render(
      <ConfirmProvider>
        <button
          onClick={() =>
            confirm({
              title: 'Test',
              body: 'Body',
              onApprove: async () => {
                throw new Error('Something went wrong');
              },
            })
          }
        >
          Trigger
        </button>
      </ConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Trigger' }));

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    const confirmButton = screen.getByRole('button', { name: 'Confirm' });
    await user.click(confirmButton);

    await waitFor(() => {
      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent('Something went wrong');
      // The AA-safe danger text (R16), not the danger fill.
      expect(alert).toHaveClass('text-danger-text');
      expect(alert).not.toHaveClass('text-danger');
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });
  });

  it('refusal renders a rejection in its own node; its cancel closes the dialog', async () => {
    const user = userEvent.setup();
    let result: boolean | undefined;

    render(
      <ConfirmProvider>
        <button
          onClick={() => {
            void confirm({
              title: 'Test',
              body: 'Body',
              onApprove: async () => {
                throw new Error('in use');
              },
              refusal: (err, { cancel }) => (
                <div role="alert" data-refused="">
                  {(err as Error).message}
                  <button type="button" onClick={cancel}>
                    Go
                  </button>
                </div>
              ),
            }).then((r) => {
              result = r;
            });
          }}
        >
          Trigger
        </button>
      </ConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Trigger' }));
    await user.click(await screen.findByRole('button', { name: 'Confirm' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveAttribute('data-refused');
    expect(alert).toHaveTextContent('in use');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Go' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(result).toBe(false);
  });

  it('a synchronous throw from onApprove shows inline and leaves the dialog usable', async () => {
    const user = userEvent.setup();

    render(
      <ConfirmProvider>
        <button
          onClick={() =>
            confirm({
              title: 'Test',
              body: 'Body',
              onApprove: (() => {
                throw new Error('Thrown at once');
              }) as unknown as () => Promise<void>,
            })
          }
        >
          Trigger
        </button>
      </ConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Trigger' }));
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Thrown at once'));
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeEnabled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('a resolved onApprove closes and resolves true', async () => {
    const user = userEvent.setup();
    let result: boolean | undefined;

    const TestComponent = () => {
      const handleClick = async () => {
        result = await confirm({
          title: 'Test',
          body: 'Body',
          onApprove: async () => {
            await new Promise((resolve) => setTimeout(resolve, 10));
          },
        });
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

    const confirmButton = screen.getByRole('button', { name: 'Confirm' });
    await user.click(confirmButton);

    await waitFor(() => {
      expect(result).toBe(true);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('hooks set the data attributes', async () => {
    const user = userEvent.setup();

    render(
      <ConfirmProvider>
        <button
          onClick={() =>
            confirm({
              title: 'Test',
              body: 'Body',
              hooks: {
                dialog: 'upd-db-dlg',
                approve: 'upd-db-go',
                cancel: 'upd-db-cancel',
              },
            })
          }
        >
          Trigger
        </button>
      </ConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Trigger' }));

    await waitFor(() => {
      const dialog = screen.getByRole('dialog');
      expect(dialog.closest('[data-upd-db-dlg]')).toBeInTheDocument();

      const approveButton = screen.getByRole('button', { name: 'Confirm' });
      expect(approveButton).toHaveAttribute('data-upd-db-go', '');
      expect(approveButton.id).toBe('cf-approve');

      const cancelButton = screen.getByRole('button', { name: 'Cancel' });
      expect(cancelButton).toHaveAttribute('data-upd-db-cancel', '');
    });
  });

  it('a name=value hook sets data-name="value"', async () => {
    const user = userEvent.setup();

    render(
      <ConfirmProvider>
        <button
          onClick={() =>
            confirm({
              title: 'Test',
              body: 'Body',
              hooks: {
                dialog: 'signin-impact',
                approve: 'signin-action=impact-apply',
                cancel: 'signin-action=impact-cancel',
              },
            })
          }
        >
          Trigger
        </button>
      </ConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Trigger' }));

    await waitFor(() => {
      expect(screen.getByRole('dialog').closest('[data-signin-impact]')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Confirm' })).toHaveAttribute('data-signin-action', 'impact-apply');
      expect(screen.getByRole('button', { name: 'Cancel' })).toHaveAttribute('data-signin-action', 'impact-cancel');
    });
  });

  it('rich body with ReactNode', async () => {
    const user = userEvent.setup();
    const errorSpy = vi.spyOn(console, 'error');

    render(
      <ConfirmProvider>
        <button
          onClick={() =>
            confirm({
              title: 'Test',
              body: (
                <>
                  <p>First paragraph</p>
                  <ul>
                    <li>An item</li>
                  </ul>
                  <p>Second paragraph</p>
                </>
              ),
            })
          }
        >
          Trigger
        </button>
      </ConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Trigger' }));

    await waitFor(() => {
      expect(screen.getByText('First paragraph')).toBeInTheDocument();
      expect(screen.getByText('Second paragraph')).toBeInTheDocument();
    });
    // The description is a div (paragraphs and lists can't sit in a <p>),
    // still naming the dialog's description, with no nesting warning.
    expect(screen.getByText('An item').closest('p')).toBeNull();
    expect(screen.getByRole('dialog')).toHaveAccessibleDescription('First paragraph An item Second paragraph');
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('error message is capped at 200 characters', async () => {
    const user = userEvent.setup();
    const longMessage = 'x'.repeat(250);

    render(
      <ConfirmProvider>
        <button
          onClick={() =>
            confirm({
              title: 'Test',
              body: 'Body',
              onApprove: async () => {
                throw new Error(longMessage);
              },
            })
          }
        >
          Trigger
        </button>
      </ConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Trigger' }));

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    const confirmButton = screen.getByRole('button', { name: 'Confirm' });
    await user.click(confirmButton);

    await waitFor(() => {
      const alert = screen.getByRole('alert');
      expect(alert.textContent?.length).toBe(200);
    });
  });

  it('Cancel while busy closes and resolves false', async () => {
    const user = userEvent.setup();
    let result: boolean | undefined;
    let resolveFn: (() => void) | null = null;

    const TestComponent = () => {
      const handleClick = async () => {
        result = await confirm({
          title: 'Test',
          body: 'Body',
          onApprove: async () => {
            await new Promise<void>((resolve) => {
              resolveFn = resolve;
            });
          },
        });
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

    const confirmButton = screen.getByRole('button', { name: 'Confirm' });
    await user.click(confirmButton);

    // Wait for busy state
    await waitFor(() => {
      expect(confirmButton).toBeDisabled();
    });

    // Press Cancel
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    await waitFor(() => {
      expect(result).toBe(false);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('a null confirmLabel shows only the cancel button', async () => {
    const user = userEvent.setup();
    let result: boolean | undefined;

    const TestComponent = () => {
      const handleClick = async () => {
        result = await confirm({
          title: 'Information',
          body: 'None of them can run now.',
          confirmLabel: null,
          cancelLabel: 'Close',
        });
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

    // Approve button should not be rendered
    expect(screen.queryByRole('button', { name: 'Confirm' })).not.toBeInTheDocument();
    expect(document.getElementById('cf-approve')).not.toBeInTheDocument();

    // Footer should have only the Close button (there's also a dialog X close button, but we focus the footer one)
    const buttons = screen.getAllByRole('button', { name: 'Close' });
    expect(buttons.length).toBe(2); // Footer button + dialog X button

    // The footer button should have focus
    const footerCloseButton = buttons.find((btn) => btn.style.minHeight === 'var(--pc-touch)' && !btn.className.includes('absolute'));
    expect(footerCloseButton).toBeDefined();
    expect(footerCloseButton).toHaveFocus();

    // Click the footer Close button
    await user.click(footerCloseButton!);

    await waitFor(() => {
      expect(result).toBe(false);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    // Check accessibility
    await user.click(screen.getByRole('button', { name: 'Trigger' }));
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

  it('settled onApprove after cancel does not affect new dialog (resolve)', async () => {
    const user = userEvent.setup();
    let resultA: boolean | undefined;
    let resultB: boolean | undefined;
    let resolveA: (() => void) | null = null;

    const TestComponent = () => {
      const handleA = async () => {
        resultA = await confirm({
          title: 'Dialog A',
          body: 'First',
          onApprove: async () => {
            await new Promise<void>((resolve) => {
              resolveA = resolve;
            });
          },
        });
      };
      const handleB = async () => {
        resultB = await confirm({
          title: 'Dialog B',
          body: 'Second',
        });
      };
      return (
        <>
          <button onClick={handleA}>Trigger A</button>
          <button onClick={handleB}>Trigger B</button>
        </>
      );
    };

    render(
      <ConfirmProvider>
        <TestComponent />
      </ConfirmProvider>
    );

    // Open dialog A and click approve
    await user.click(screen.getByRole('button', { name: 'Trigger A' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Dialog A' })).toBeInTheDocument();
    });

    const approveA = screen.getByRole('button', { name: 'Confirm' });
    await user.click(approveA);

    // Wait for busy state
    await waitFor(() => {
      expect(approveA).toBeDisabled();
    });

    // Cancel dialog A
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    await waitFor(() => {
      expect(resultA).toBe(false);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    // Open dialog B
    await user.click(screen.getByRole('button', { name: 'Trigger B' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Dialog B' })).toBeInTheDocument();
    });

    // Now settle dialog A's onApprove
    act(() => {
      resolveA!();
    });

    // Wait a tick for the promise to settle
    await waitFor(() => {
      // Dialog B should still be open
      expect(screen.getByRole('heading', { name: 'Dialog B' })).toBeInTheDocument();
    });

    // No error should be shown
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    // resultA should still be false (resolved once when cancelled)
    expect(resultA).toBe(false);
  });

  it('settled onApprove after cancel does not affect new dialog (reject)', async () => {
    const user = userEvent.setup();
    let resultA: boolean | undefined;
    let resultB: boolean | undefined;
    let rejectA: ((err: Error) => void) | null = null;

    const TestComponent = () => {
      const handleA = async () => {
        resultA = await confirm({
          title: 'Dialog A',
          body: 'First',
          onApprove: async () => {
            await new Promise<void>((_, reject) => {
              rejectA = reject;
            });
          },
        });
      };
      const handleB = async () => {
        resultB = await confirm({
          title: 'Dialog B',
          body: 'Second',
        });
      };
      return (
        <>
          <button onClick={handleA}>Trigger A</button>
          <button onClick={handleB}>Trigger B</button>
        </>
      );
    };

    render(
      <ConfirmProvider>
        <TestComponent />
      </ConfirmProvider>
    );

    // Open dialog A and click approve
    await user.click(screen.getByRole('button', { name: 'Trigger A' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Dialog A' })).toBeInTheDocument();
    });

    const approveA = screen.getByRole('button', { name: 'Confirm' });
    await user.click(approveA);

    // Wait for busy state
    await waitFor(() => {
      expect(approveA).toBeDisabled();
    });

    // Cancel dialog A
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    await waitFor(() => {
      expect(resultA).toBe(false);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    // Open dialog B
    await user.click(screen.getByRole('button', { name: 'Trigger B' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Dialog B' })).toBeInTheDocument();
    });

    // Now settle dialog A's onApprove with rejection
    act(() => {
      rejectA!(new Error('Dialog A error'));
    });

    // Wait a tick for the promise to settle
    await waitFor(() => {
      // Dialog B should still be open
      expect(screen.getByRole('heading', { name: 'Dialog B' })).toBeInTheDocument();
    });

    // No error from A should be shown in B
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    // resultA should still be false (resolved once when cancelled)
    expect(resultA).toBe(false);
  });

  it('onApprove rejecting with a string settles', async () => {
    const user = userEvent.setup();

    render(
      <ConfirmProvider>
        <button
          onClick={() =>
            confirm({
              title: 'Test',
              body: 'Body',
              onApprove: async () => {
                throw 'String error';
              },
            })
          }
        >
          Trigger
        </button>
      </ConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Trigger' }));

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    const confirmButton = screen.getByRole('button', { name: 'Confirm' });
    await user.click(confirmButton);

    await waitFor(() => {
      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent('An error occurred');
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      // Button should be re-enabled
      expect(confirmButton).not.toBeDisabled();
    });
  });

  it('onApprove throwing undefined settles', async () => {
    const user = userEvent.setup();

    render(
      <ConfirmProvider>
        <button
          onClick={() =>
            confirm({
              title: 'Test',
              body: 'Body',
              onApprove: async () => {
                throw undefined;
              },
            })
          }
        >
          Trigger
        </button>
      </ConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Trigger' }));

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    const confirmButton = screen.getByRole('button', { name: 'Confirm' });
    await user.click(confirmButton);

    await waitFor(() => {
      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent('An error occurred');
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      // Button should be re-enabled
      expect(confirmButton).not.toBeDisabled();
    });
  });

  it('ack keeps approve disabled until ticked', async () => {
    const user = userEvent.setup();
    let result: boolean | undefined;

    const TestComponent = () => {
      const handleClick = async () => {
        result = await confirm({
          title: 'Enable LAN-only',
          body: 'This will disable access over the VPN.',
          ack: { label: 'I understand the consequences' },
        });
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

    // Approve button should be disabled initially
    const approveButton = screen.getByRole('button', { name: 'Confirm' });
    expect(approveButton).toBeDisabled();

    // Find and tick the checkbox
    const checkbox = screen.getByRole('checkbox', { name: 'I understand the consequences' });
    await user.click(checkbox);

    // Approve button should now be enabled
    await waitFor(() => {
      expect(approveButton).not.toBeDisabled();
    });

    // Click approve
    await user.click(approveButton);

    await waitFor(() => {
      expect(result).toBe(true);
    });
  });

  it('ack: Cancel has the initial focus, not the checkbox before it', async () => {
    const user = userEvent.setup();
    const TestComponent = () => (
      <button onClick={() => void confirm({ title: 'Enable x?', body: 'b', ack: { label: 'I checked' } })}>Trigger</button>
    );
    render(
      <ConfirmProvider>
        <TestComponent />
      </ConfirmProvider>
    );
    await user.click(screen.getByRole('button', { name: 'Trigger' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus());
    // And it stays there (no later autofocus moves it).
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
  });

  it('ack hook is on the checkbox', async () => {
    const user = userEvent.setup();

    render(
      <ConfirmProvider>
        <button
          onClick={() =>
            confirm({
              title: 'Test',
              body: 'Body',
              ack: { label: 'I understand', hook: 'lan-ack' },
            })
          }
        >
          Trigger
        </button>
      </ConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Trigger' }));

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    const checkbox = screen.getByRole('checkbox', { name: 'I understand' });
    expect(checkbox).toHaveAttribute('data-lan-ack', '');
  });

  it('Enter with ack unticked does not approve', async () => {
    const user = userEvent.setup();
    let result: boolean | undefined;

    const TestComponent = () => {
      const handleClick = async () => {
        result = await confirm({
          title: 'Enable LAN-only',
          body: 'This will disable access over the VPN.',
          ack: { label: 'I understand the consequences' },
        });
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

    const approveButton = screen.getByRole('button', { name: 'Confirm' });

    // Approve button should be disabled
    expect(approveButton).toBeDisabled();

    // A disabled button can't take the focus; Enter pressed for real on the
    // dialog and on the checkbox approves nothing.
    const checkbox = screen.getByRole('checkbox', { name: 'I understand the consequences' });
    approveButton.focus();
    expect(document.activeElement).not.toBe(approveButton);
    const dialog = screen.getByRole('dialog');
    dialog.focus();
    expect(document.activeElement).toBe(dialog);
    await user.keyboard('{Enter}');
    checkbox.focus();
    expect(document.activeElement).toBe(checkbox);
    await user.keyboard('{Enter}');
    // A click on the disabled button does nothing either.
    await user.click(approveButton);

    // Dialog should still be open and result should be undefined
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(result).toBeUndefined();
    expect(checkbox).not.toBeChecked();

    // Now tick the checkbox
    await user.click(checkbox);

    // Approve button should now be enabled
    await waitFor(() => {
      expect(approveButton).not.toBeDisabled();
    });

    // Enter on the focused approve button now approves.
    approveButton.focus();
    expect(document.activeElement).toBe(approveButton);
    await user.keyboard('{Enter}');

    await waitFor(() => {
      expect(result).toBe(true);
    });
  });

  it('vitest-axe passes with ack', async () => {
    const user = userEvent.setup();

    render(
      <ConfirmProvider>
        <button
          onClick={() =>
            confirm({
              title: 'Test',
              body: 'Body',
              ack: { label: 'I understand the consequences' },
            })
          }
        >
          Trigger
        </button>
      </ConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Trigger' }));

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

  it('a node approve label and the content class', async () => {
    const user = userEvent.setup();
    render(
      <ConfirmProvider>
        <button
          onClick={() =>
            confirm({
              title: 'Back up',
              body: 'Body',
              confirmLabel: <span data-live-label="">Back up gitea</span>,
              className: 'sheet-below-md',
              hooks: { dialog: 'x-dialog' },
            })
          }
        >
          Trigger
        </button>
      </ConfirmProvider>
    );
    await user.click(screen.getByRole('button', { name: 'Trigger' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveAttribute('data-x-dialog');
    expect(dialog).toHaveClass('sheet-below-md');
    expect(screen.getByRole('button', { name: 'Back up gitea' }).querySelector('[data-live-label]')).not.toBeNull();
  });

  it('gives the focus back to what opened it on close', async () => {
    const user = userEvent.setup();
    const Trigger = () => <button onClick={() => void confirm({ title: 'Delete?', body: 'Are you sure?' })}>Trigger</button>;
    render(
      <ConfirmProvider>
        <Trigger />
      </ConfirmProvider>
    );
    const trigger = screen.getByRole('button', { name: 'Trigger' });
    await user.click(trigger);
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
  });
});
