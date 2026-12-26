import * as React from 'react';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { Toaster } from '../toast';
import { Dialog, DialogContent, DialogTitle } from '../dialog';
import { Sheet, SheetContent, SheetTitle } from '../sheet';
import { ShownOnceSecret, PD_DIALOG_CLOSE, PD_DIALOG_TITLE_ID } from './shown-once';

const SECRET = 'https://auth.example.org/setup?token=Zx9-s3cr3t-Value';

let writeText: ReturnType<typeof vi.fn>;
let logs: ReturnType<typeof vi.spyOn>[];

beforeEach(() => {
  writeText = vi.fn(() => Promise.resolve());
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });
  logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
});

/** The page around the box: the value lives only in its state; onDone drops it. */
function Host({ inDialog = false, onDone }: { inDialog?: boolean; onDone?: () => void }) {
  const [secret, setSecret] = React.useState<string | null>(SECRET);
  const drop = () => {
    onDone?.();
    setSecret(null);
  };
  const box = secret ? (
    <ShownOnceSecret
      title="Setup link for carol"
      value={secret}
      meta="Works once, for 7 days."
      extra={<p>Send it to carol yourself.</p>}
      onDone={drop}
    />
  ) : (
    <p>Gone.</p>
  );
  if (!inDialog)
    return (
      <main>
        <button type="button">Elsewhere</button>
        {box}
      </main>
    );
  return (
    <Dialog open={secret !== null} onOpenChange={(o) => !o && drop()}>
      <DialogContent closeProps={PD_DIALOG_CLOSE} aria-describedby={undefined}>
        <DialogTitle id={PD_DIALOG_TITLE_ID}>Setup link</DialogTitle>
        {box}
      </DialogContent>
    </Dialog>
  );
}

function holdsSecret(): boolean {
  if (document.documentElement.outerHTML.includes(SECRET)) return true;
  return Array.from(document.querySelectorAll('input, textarea')).some(
    (el) => (el as HTMLInputElement).value === SECRET
  );
}

function nothingKept() {
  expect(holdsSecret()).toBe(false);
  expect(sessionStorage.length).toBe(0);
  expect(localStorage.length).toBe(0);
  expect(location.href).not.toContain('s3cr3t');
  for (const spy of logs) {
    expect(JSON.stringify(spy.mock.calls)).not.toContain('s3cr3t');
  }
}

describe('ShownOnceSecret', () => {
  it('copy and done; nothing kept', async () => {
    // The box: a region with the title, the read-only value, Copy, Done, then meta and extra.
    const { container } = render(
      <>
        <Host />
        <Toaster />
      </>
    );
    const region = screen.getByRole('region', { name: 'One-time secret' });
    expect(region.tagName).toBe('SECTION');
    expect(region).toHaveTextContent('Setup link for carol');
    const input = container.querySelector<HTMLInputElement>('#pd-secret-value')!;
    expect(input.value).toBe(SECRET);
    expect(input.readOnly).toBe(true);
    expect(input).toHaveAccessibleName();
    expect(input.className).toContain('font-mono');
    const copy = container.querySelector<HTMLButtonElement>('[data-act="copy-secret"]')!;
    const done = container.querySelector<HTMLButtonElement>('[data-act="hide-secret"]')!;
    expect(copy).toHaveTextContent('Copy');
    expect(done).toHaveTextContent('Done');
    expect(region).toHaveTextContent('Works once, for 7 days.');
    expect(region).toHaveTextContent('Send it to carol yourself.');
    expect(
      (
        await axe(container, {
          rules: { 'color-contrast': { enabled: false } },
        })
      ).violations
    ).toEqual([]);

    // Copy: the clipboard gets the value; the toast says Copied.
    await userEvent.click(copy);
    expect(writeText).toHaveBeenCalledWith(SECRET);
    expect(await screen.findByText('Copied.')).toBeInTheDocument();

    // Done drops it.
    await userEvent.click(done);
    expect(screen.getByText('Gone.')).toBeInTheDocument();
    nothingKept();
    cleanup();

    // Esc elsewhere on the page (closing some other menu) keeps it.
    render(<Host />);
    screen.getByRole('button', { name: 'Elsewhere' }).focus();
    await userEvent.keyboard('{Escape}');
    expect(holdsSecret()).toBe(true);
    document.body.focus();
    await userEvent.keyboard('{Escape}');
    expect(holdsSecret()).toBe(true);
    // Esc from inside the box drops it.
    document.querySelector<HTMLInputElement>('#pd-secret-value')!.focus();
    await userEvent.keyboard('{Escape}');
    expect(screen.getByText('Gone.')).toBeInTheDocument();
    nothingKept();
    cleanup();

    // pagehide drops it.
    render(<Host />);
    expect(holdsSecret()).toBe(true);
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(screen.getByText('Gone.')).toBeInTheDocument();
    nothingKept();
    cleanup();

    // Unmount calls onDone (once).
    const onDone = vi.fn();
    const r = render(<ShownOnceSecret title="t" value={SECRET} meta="" onDone={onDone} />);
    r.unmount();
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    nothingKept();

    // Done, then the unmount it causes: onDone once.
    const onDone2 = vi.fn();
    render(<Host onDone={onDone2} />);
    await userEvent.click(document.querySelector<HTMLButtonElement>('[data-act="hide-secret"]')!);
    await new Promise((res) => setTimeout(res, 10));
    expect(onDone2).toHaveBeenCalledTimes(1);
    cleanup();

    // StrictMode's test unmount doesn't drop it.
    render(
      <React.StrictMode>
        <Host />
      </React.StrictMode>
    );
    await new Promise((res) => setTimeout(res, 10));
    expect(holdsSecret()).toBe(true);
    cleanup();

    // In a people dialog: the close control is data-act="dialog-close", the title #pd-dialog-title.
    render(<Host inDialog />);
    const dialog = await screen.findByRole('dialog');
    const title = document.getElementById('pd-dialog-title')!;
    expect(title).toHaveTextContent('Setup link');
    expect(dialog).toHaveAttribute('aria-labelledby', 'pd-dialog-title');
    const close = dialog.querySelector<HTMLButtonElement>('[data-act="dialog-close"]')!;
    expect(close).toHaveAccessibleName('Close');
    expect(holdsSecret()).toBe(true);
    await userEvent.click(close);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    nothingKept();
    cleanup();

    // A people sheet takes the same hooks.
    render(
      <Sheet open>
        <SheetContent closeProps={PD_DIALOG_CLOSE} aria-describedby={undefined}>
          <SheetTitle id={PD_DIALOG_TITLE_ID}>Invite</SheetTitle>
        </SheetContent>
      </Sheet>
    );
    const sheet = await screen.findByRole('dialog');
    expect(sheet).toHaveAttribute('aria-labelledby', 'pd-dialog-title');
    expect(sheet.querySelector('[data-act="dialog-close"]')).toHaveAccessibleName('Close');
  });

  it('a copy the browser refuses selects the value instead, with no toast', async () => {
    writeText.mockImplementation(() => Promise.reject(new Error('denied')));
    render(
      <>
        <ShownOnceSecret title="Password" value={SECRET} meta="" onDone={() => {}} mono={false} />
        <Toaster />
      </>
    );
    const input = document.querySelector<HTMLInputElement>('#pd-secret-value')!;
    expect(input.className).not.toContain('font-mono');
    await userEvent.click(screen.getByRole('button', { name: 'Copy' }));
    await waitFor(() => expect(input.selectionEnd).toBe(SECRET.length));
    expect(input.selectionStart).toBe(0);
    expect(screen.queryByText('Copied.')).toBeNull();
    for (const spy of logs) expect(JSON.stringify(spy.mock.calls)).not.toContain('s3cr3t');
  });
});
