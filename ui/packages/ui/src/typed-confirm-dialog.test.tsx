import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import { render as rtlRender, screen, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { TypedConfirmProvider, typedConfirm } from './typed-confirm-dialog';
import { READ_ONLY_REASON } from './shell/session-context';
import { IMPERSONATING, makeSession, SessionValue } from '../test/session-fixture';

/** Renders ui signed in (the approve is a write: read-only without a session). */
const render = (ui: React.ReactElement) => rtlRender(<SessionValue session={makeSession()}>{ui}</SessionValue>);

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

  it('the approve handler does nothing on a mismatch, however it is reached', async () => {
    const user = userEvent.setup();
    const onApprove = vi.fn(() => Promise.resolve());

    render(
      <TypedConfirmProvider>
        <button onClick={() => typedConfirm({ expected: 'DELETE', title: 'Delete?', body: 'b', onApprove })}>
          Trigger
        </button>
      </TypedConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Trigger' }));
    await user.type(await screen.findByRole('textbox'), 'delete');
    // No public path reaches the handler's own check: the approve button's onClick
    // is its only caller (no form, no Enter handler), and React drops events on a
    // disabled button even with the DOM attribute removed. So call it through
    // React's props, as a future caller would.
    const btn = document.getElementById('cf-approve') as HTMLButtonElement;
    const propsKey = Object.keys(btn).find((k) => k.startsWith('__reactProps'))!;
    const { onClick } = (btn as unknown as Record<string, { onClick: (e: unknown) => void }>)[propsKey]!;
    await act(async () => onClick({ preventDefault() {}, stopPropagation() {} }));
    expect(onApprove).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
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

  it('Input is focused on open', async () => {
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
      const input = document.getElementById('cf-typed') as HTMLInputElement;
      expect(input).toHaveFocus();
    });
  });

  it('the phrase shows in the hook element', async () => {
    const user = userEvent.setup();

    render(
      <TypedConfirmProvider>
        <button
          onClick={() =>
            typedConfirm({
              expected: 'DELETE',
              title: 'Delete?',
              body: 'Type DELETE',
              hooks: {
                phrase: 'phrase-hook',
              },
            })
          }
        >
          Trigger
        </button>
      </TypedConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Trigger' }));

    await waitFor(() => {
      const phraseElement = document.querySelector('[data-phrase-hook]');
      expect(phraseElement).toBeInTheDocument();
      expect(phraseElement?.textContent).toBe('DELETE');
    });
  });

  it('note shows under the input', async () => {
    const user = userEvent.setup();

    render(
      <TypedConfirmProvider>
        <button
          onClick={() =>
            typedConfirm({
              expected: 'DELETE',
              title: 'Delete?',
              body: 'Type DELETE',
              note: <span>This is a note</span>,
            })
          }
        >
          Trigger
        </button>
      </TypedConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Trigger' }));

    await waitFor(() => {
      expect(screen.getByText('This is a note')).toBeInTheDocument();
    });
  });

  it('hooks set all the data attributes', async () => {
    const user = userEvent.setup();

    render(
      <TypedConfirmProvider>
        <button
          onClick={() =>
            typedConfirm({
              expected: 'DELETE',
              title: 'Delete?',
              body: 'Type DELETE',
              hooks: {
                dialog: 'dlg',
                input: 'inp',
                phrase: 'phr',
                approve: 'app',
                cancel: 'can',
              },
            })
          }
        >
          Trigger
        </button>
      </TypedConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Trigger' }));

    await waitFor(() => {
      const dialog = screen.getByRole('dialog');
      expect(dialog.closest('[data-dlg]')).toBeInTheDocument();

      const input = document.getElementById('cf-typed');
      expect(input).toHaveAttribute('data-inp', '');

      const phrase = document.querySelector('[data-phr]');
      expect(phrase).toBeInTheDocument();

      const approveButton = document.getElementById('cf-approve');
      expect(approveButton).toHaveAttribute('data-app', '');

      const cancelButton = screen.getByRole('button', { name: 'Cancel' });
      expect(cancelButton).toHaveAttribute('data-can', '');
    });
  });

  it('onApprove works with typed confirm', async () => {
    const user = userEvent.setup();
    let result: boolean | undefined;

    const TestComponent = () => {
      const handleClick = async () => {
        result = await typedConfirm({
          expected: 'DELETE',
          title: 'Delete?',
          body: 'Type DELETE',
          onApprove: async () => {
            await new Promise((resolve) => setTimeout(resolve, 10));
          },
        });
      };
      return <button onClick={handleClick}>Trigger</button>;
    };

    render(
      <TypedConfirmProvider>
        <TestComponent />
      </TypedConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Trigger' }));

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    const input = document.getElementById('cf-typed') as HTMLInputElement;
    await user.type(input, 'DELETE');

    const confirmButton = document.getElementById('cf-approve') as HTMLButtonElement;
    await user.click(confirmButton);

    await waitFor(() => {
      expect(result).toBe(true);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('rejected onApprove shows error in typed confirm', async () => {
    const user = userEvent.setup();

    render(
      <TypedConfirmProvider>
        <button
          onClick={() =>
            typedConfirm({
              expected: 'DELETE',
              title: 'Delete?',
              body: 'Type DELETE',
              onApprove: async () => {
                throw new Error('Failed to delete');
              },
            })
          }
        >
          Trigger
        </button>
      </TypedConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Trigger' }));

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    const input = document.getElementById('cf-typed') as HTMLInputElement;
    await user.type(input, 'DELETE');

    const confirmButton = document.getElementById('cf-approve') as HTMLButtonElement;
    await user.click(confirmButton);

    await waitFor(() => {
      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent('Failed to delete');
      // The AA-safe danger text (R16), not the danger fill.
      expect(alert).toHaveClass('text-danger-text');
      expect(alert).not.toHaveClass('text-danger');
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });
  });

  it('a synchronous throw from onApprove shows inline and leaves the dialog usable', async () => {
    const user = userEvent.setup();

    render(
      <TypedConfirmProvider>
        <button
          onClick={() =>
            typedConfirm({
              expected: 'DELETE',
              title: 'Delete?',
              body: 'Type DELETE',
              onApprove: (() => {
                throw new Error('Thrown at once');
              }) as unknown as () => Promise<void>,
            })
          }
        >
          Trigger
        </button>
      </TypedConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Trigger' }));
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
    await user.type(document.getElementById('cf-typed') as HTMLInputElement, 'DELETE');
    await user.click(document.getElementById('cf-approve') as HTMLButtonElement);

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Thrown at once'));
    expect(document.getElementById('cf-approve')).toBeEnabled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('settled onApprove after cancel does not affect new dialog (resolve)', async () => {
    const user = userEvent.setup();
    let resultA: boolean | undefined;
    let resultB: boolean | undefined;
    let resolveA: (() => void) | null = null;

    const TestComponent = () => {
      const handleA = async () => {
        resultA = await typedConfirm({
          expected: 'DELETE',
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
        resultB = await typedConfirm({
          expected: 'CONFIRM',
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
      <TypedConfirmProvider>
        <TestComponent />
      </TypedConfirmProvider>
    );

    // Open dialog A, type, and click approve
    await user.click(screen.getByRole('button', { name: 'Trigger A' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Dialog A' })).toBeInTheDocument();
    });

    const inputA = document.getElementById('cf-typed') as HTMLInputElement;
    await user.type(inputA, 'DELETE');

    const approveA = document.getElementById('cf-approve') as HTMLButtonElement;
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
        resultA = await typedConfirm({
          expected: 'DELETE',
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
        resultB = await typedConfirm({
          expected: 'CONFIRM',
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
      <TypedConfirmProvider>
        <TestComponent />
      </TypedConfirmProvider>
    );

    // Open dialog A, type, and click approve
    await user.click(screen.getByRole('button', { name: 'Trigger A' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Dialog A' })).toBeInTheDocument();
    });

    const inputA = document.getElementById('cf-typed') as HTMLInputElement;
    await user.type(inputA, 'DELETE');

    const approveA = document.getElementById('cf-approve') as HTMLButtonElement;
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

  it('a rich body sits in a div, not a <p>, and stays the description', async () => {
    const user = userEvent.setup();
    const errorSpy = vi.spyOn(console, 'error');

    render(
      <TypedConfirmProvider>
        <button
          onClick={() =>
            typedConfirm({
              expected: 'DELETE',
              title: 'Delete?',
              body: (
                <>
                  <p>First paragraph</p>
                  <ul>
                    <li>An item</li>
                  </ul>
                </>
              ),
            })
          }
        >
          Trigger
        </button>
      </TypedConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Trigger' }));
    await waitFor(() => expect(screen.getByText('An item')).toBeInTheDocument());
    expect(screen.getByText('An item').closest('p')).toBeNull();
    expect(screen.getByRole('dialog')).toHaveAccessibleDescription('First paragraph An item');
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('the label shows the phrase to type, as drawn', async () => {
    const user = userEvent.setup();

    render(
      <TypedConfirmProvider>
        <button
          onClick={() =>
            typedConfirm({ expected: 'DELETE', title: 'Delete?', body: 'Sure?', hooks: { phrase: 'phr' } })
          }
        >
          Trigger
        </button>
      </TypedConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Trigger' }));
    const input = await screen.findByLabelText('Type DELETE to confirm');
    expect(input).toHaveAttribute('id', 'cf-typed');
    expect(input).toHaveAttribute('autocomplete', 'off');
    const phrase = document.querySelector('[data-phr]')!;
    expect(phrase.tagName).toBe('CODE');
    expect(phrase).toBeVisible();
    expect(phrase.closest('label')).toBeTruthy();
  });

  it('a long phrase wraps; the note can follow the typed value; className on the content', async () => {
    const user = userEvent.setup();
    const FP = 'SHA256:Zz91kT0qWb4mE7sLx2Ncr8YvJ5hDf3Ug6Pa0Pq';

    render(
      <TypedConfirmProvider>
        <button
          onClick={() =>
            typedConfirm({
              expected: FP,
              title: 'Un-revoke?',
              body: 'Sure?',
              className: 'bottom-sheet-test',
              hooks: { phrase: 'phr' },
              note: (typed) => (typed && typed !== FP ? "It doesn't match yet." : ''),
            })
          }
        >
          Trigger
        </button>
      </TypedConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Trigger' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.className).toContain('bottom-sheet-test');
    const phrase = document.querySelector('[data-phr]')!;
    expect(phrase.className).toContain('break-all');
    expect(phrase.closest('label')!.className).toContain('leading-normal');
    // Empty: no note; a partial value: the note; the full value: none.
    expect(screen.queryByText("It doesn't match yet.")).toBeNull();
    const input = document.getElementById('cf-typed') as HTMLInputElement;
    await user.type(input, 'SHA256:Zz91');
    expect(screen.getByText("It doesn't match yet.")).toBeInTheDocument();
    await user.clear(input);
    await user.type(input, FP);
    expect(screen.queryByText("It doesn't match yet.")).toBeNull();
  });

  it('onApprove rejecting with a string settles', async () => {
    const user = userEvent.setup();

    render(
      <TypedConfirmProvider>
        <button
          onClick={() =>
            typedConfirm({
              expected: 'DELETE',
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
      </TypedConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Trigger' }));

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    const input = document.getElementById('cf-typed') as HTMLInputElement;
    await user.type(input, 'DELETE');

    const confirmButton = document.getElementById('cf-approve') as HTMLButtonElement;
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
      <TypedConfirmProvider>
        <button
          onClick={() =>
            typedConfirm({
              expected: 'DELETE',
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
      </TypedConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Trigger' }));

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    const input = document.getElementById('cf-typed') as HTMLInputElement;
    await user.type(input, 'DELETE');

    const confirmButton = document.getElementById('cf-approve') as HTMLButtonElement;
    await user.click(confirmButton);

    await waitFor(() => {
      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent('An error occurred');
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      // Button should be re-enabled
      expect(confirmButton).not.toBeDisabled();
    });
  });

  const optionOpts = (onApprove?: (r: { option: boolean }) => Promise<void>) => ({
    expected: 'grafana',
    title: 'Delete Grafana?',
    body: 'Deleting grafana is permanent.',
    confirmLabel: 'Back up and delete grafana',
    danger: true,
    hooks: { approve: 'inst-delete=1', input: 'inst-del-confirm' },
    option: {
      label: 'Delete without a backup',
      description: 'Off by default.',
      hook: 'inst-del-nobackup',
      noteHook: 'inst-del-nobackup-warn',
      whenOn: { note: 'No backup will be taken.', confirmLabel: 'Delete grafana without a backup' },
    },
    onApprove,
  });

  it('typed: option row off by default, ticking renames and shows the note', async () => {
    const user = userEvent.setup();
    render(
      <TypedConfirmProvider>
        <button onClick={() => typedConfirm(optionOpts())}>Trigger</button>
      </TypedConfirmProvider>
    );
    await user.click(screen.getByRole('button', { name: 'Trigger' }));
    const box = (await screen.findByRole('checkbox', { name: /Delete without a backup/ })) as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(box).toHaveAttribute('data-inst-del-nobackup');
    expect(box).toHaveAccessibleDescription('Off by default.');
    const approve = document.getElementById('cf-approve') as HTMLButtonElement;
    // A hook with a value: data-inst-delete="1".
    expect(approve.getAttribute('data-inst-delete')).toBe('1');
    expect(document.getElementById('cf-typed')).toHaveAttribute('data-inst-del-confirm');
    expect(approve).toHaveTextContent('Back up and delete grafana');
    expect(document.querySelector('[data-inst-del-nobackup-warn]')).toBeNull();
    expect(screen.queryByText('No backup will be taken.')).toBeNull();

    await user.click(box);
    expect(box.checked).toBe(true);
    expect(approve).toHaveTextContent('Delete grafana without a backup');
    const note = document.querySelector('[data-inst-del-nobackup-warn]');
    expect(note).toHaveTextContent('No backup will be taken.');
    // The row turns red while ticked.
    expect(box.closest('[data-cf-option]')?.className).toMatch(/border-danger/);
    expect((await axe(document.body, { rules: { 'color-contrast': { enabled: false } } })).violations).toEqual([]);

    await user.click(box);
    expect(approve).toHaveTextContent('Back up and delete grafana');
    expect(document.querySelector('[data-inst-del-nobackup-warn]')).toBeNull();
  });

  it('typed: onApprove gets the option', async () => {
    const user = userEvent.setup();
    const seen: boolean[] = [];
    const onApprove = vi.fn(async (r: { option: boolean }) => {
      seen.push(r.option);
      throw new Error('refused');
    });
    render(
      <TypedConfirmProvider>
        <button onClick={() => typedConfirm(optionOpts(onApprove))}>Trigger</button>
      </TypedConfirmProvider>
    );
    await user.click(screen.getByRole('button', { name: 'Trigger' }));
    const input = (await screen.findByRole('textbox')) as HTMLInputElement;
    await user.type(input, 'grafana');
    const approve = document.getElementById('cf-approve') as HTMLButtonElement;
    await user.click(approve);
    await screen.findByRole('alert');
    await user.click(screen.getByRole('checkbox', { name: /Delete without a backup/ }));
    await user.click(approve);
    await waitFor(() => expect(seen).toEqual([false, true]));
    // A fresh dialog starts unticked.
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Trigger' }));
    const again = (await screen.findByRole('checkbox', { name: /Delete without a backup/ })) as HTMLInputElement;
    expect(again.checked).toBe(false);
  });
});

describe('TypedConfirmDialog while impersonating', () => {
  it('the approve is read-only with the reason, even with the id typed', async () => {
    const user = userEvent.setup();
    const onApprove = vi.fn(async () => {});
    rtlRender(
      <SessionValue session={makeSession({ impersonation: IMPERSONATING })}>
        <TypedConfirmProvider>
          <button
            onClick={() =>
              typedConfirm({
                expected: 'grafana',
                title: 'Delete grafana?',
                body: 'b',
                onApprove,
                option: {
                  label: 'Delete without a backup',
                  description: 'Off by default.',
                  whenOn: { note: 'No backup will be taken.', confirmLabel: 'Delete grafana without a backup' },
                },
              })
            }
          >
            Trigger
          </button>
        </TypedConfirmProvider>
      </SessionValue>
    );
    await user.click(screen.getByRole('button', { name: 'Trigger' }));
    await user.type(await screen.findByRole('textbox'), 'grafana');
    const approve = document.getElementById('cf-approve') as HTMLButtonElement;
    expect(approve).toBeDisabled();
    expect(approve).toHaveAttribute('title', READ_ONLY_REASON);
    // The option is a write too.
    expect(screen.getByRole('checkbox', { name: 'Delete without a backup' })).toBeDisabled();
    await user.click(approve);
    expect(onApprove).not.toHaveBeenCalled();
  });
});

describe('TypedConfirmDialog while the approve is in flight', () => {
  it('holdWhileBusy: Cancel, Esc and × do nothing; the dialog ends with the answer', async () => {
    const user = userEvent.setup();
    let finish: () => void = () => {};
    const onApprove = vi.fn(() => new Promise<void>((r) => (finish = r)));
    const results: boolean[] = [];
    render(
      <TypedConfirmProvider>
        <button
          onClick={() =>
            void typedConfirm({
              expected: 'grafana',
              title: 'Delete grafana?',
              body: 'b',
              onApprove,
              holdWhileBusy: true,
            }).then((ok) => results.push(ok))
          }
        >
          Trigger
        </button>
      </TypedConfirmProvider>
    );
    await user.click(screen.getByRole('button', { name: 'Trigger' }));
    await user.type(await screen.findByRole('textbox'), 'grafana');
    await user.click(document.getElementById('cf-approve')!);
    expect(onApprove).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Close' })).toBeDisabled();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(results).toEqual([]);
    await act(async () => finish());
    await waitFor(() => expect(results).toEqual([true]));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});

describe('TypedConfirmDialog with an id, a result slot, trim and its own refusal', () => {
  it('hooks.id names the input, trim matches the trimmed value, the refusal renders in the result slot', async () => {
    const user = userEvent.setup();
    const onApprove = vi.fn(() => Promise.reject(new Error('refused: in use')));
    render(
      <TypedConfirmProvider>
        <button
          onClick={() =>
            void typedConfirm({
              expected: 'scans',
              title: 'Remove?',
              body: 'b',
              trim: true,
              hooks: { input: 'x-input', id: 'x-scans', result: 'x-result' },
              refusal: (err) => <span data-own="">{'own: ' + (err as Error).message}</span>,
              onApprove,
            })
          }
        >
          Trigger
        </button>
      </TypedConfirmProvider>
    );
    await user.click(screen.getByRole('button', { name: 'Trigger' }));
    const input = (await screen.findByRole('textbox')) as HTMLInputElement;
    expect(input.id).toBe('x-scans');
    expect(document.getElementById('cf-typed')).toBeNull();
    expect(screen.getByLabelText(/Type/)).toBe(input);
    // The result slot is there before any answer, empty.
    const slot = document.querySelector('[data-x-result]')!;
    expect(slot).toBeInTheDocument();
    expect(slot.textContent).toBe('');
    const go = document.getElementById('cf-approve') as HTMLButtonElement;
    await user.type(input, 'scan');
    expect(go).toBeDisabled();
    await user.type(input, 's ');
    expect(go).toBeEnabled();
    await user.click(go);
    await waitFor(() => expect(slot.querySelector('[data-own]')?.textContent).toBe('own: refused: in use'));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('without trim a trailing space keeps it off', async () => {
    const user = userEvent.setup();
    render(
      <TypedConfirmProvider>
        <button onClick={() => void typedConfirm({ expected: 'scans', title: 'Remove?', body: 'b' })}>Trigger</button>
      </TypedConfirmProvider>
    );
    await user.click(screen.getByRole('button', { name: 'Trigger' }));
    await user.type(await screen.findByRole('textbox'), 'scans ');
    expect(document.getElementById('cf-approve')).toBeDisabled();
  });

  it('gives the focus back to what opened it on close', async () => {
    const user = userEvent.setup();
    const Trigger = () => (
      <button onClick={() => void typedConfirm({ title: 'Remove scans?', expected: 'scans', body: 'b' })}>
        Trigger
      </button>
    );
    render(
      <TypedConfirmProvider>
        <Trigger />
      </TypedConfirmProvider>
    );
    const trigger = screen.getByRole('button', { name: 'Trigger' });
    await user.click(trigger);
    await screen.findByRole('textbox');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
  });
});
