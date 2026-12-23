import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { SecretView } from '@portcullis/api';
import type { SecretEdit } from '../../../lib/settings/draft';
import { SecretEditor } from './secret';
import { opt, renderEditor, serveEditors } from '../../../test/editor-render';
import { AXE_RULES } from '../../../test/test-render';
import { IMPERSONATING, makeSession } from '../../../../../packages/ui/test/session-fixture';

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
});

const TYPED = 'hunter2-correct-horse';
const pw = opt('secret', { key: 'admin_pw', label: 'Admin password', generate: { length: 32, charset: 'alnum' } });
const setState: SecretView = { set: true, updated_at: '2026-12-09T10:00:00', generated: true };

/** The draft's side: the edit of one secret (keep = none), every edit logged. */
function HeldSecret({ state, seen, shown = true }: { state: SecretView; seen: SecretEdit[]; shown?: boolean }) {
  const [edit, setEdit] = React.useState<SecretEdit | undefined>(undefined);
  const [open, setOpen] = React.useState(shown);
  return (
    <>
      <button type="button" onClick={() => setOpen((x) => !x)}>
        toggle
      </button>
      <output data-draft-mode="">{edit ? edit.mode : 'keep'}</output>
      {open && (
        <SecretEditor
          o={pw}
          state={state}
          edit={edit}
          onChange={(e) => {
            seen.push(e);
            setEdit(e.mode === 'keep' ? undefined : e);
          }}
        />
      )}
    </>
  );
}

describe('<SecretEditor>', () => {
  it('secret: Replace shows a password field, Cancel empties it', async () => {
    serveEditors();
    const seen: SecretEdit[] = [];
    const { container } = renderEditor(<HeldSecret state={setState} seen={seen} />);
    expect(await screen.findByText(/^Set/)).toHaveTextContent('Set (updated 9 Dec 2026, generated)');
    expect(container.querySelector('[data-action="secret-generate"]')).toHaveTextContent('Generate');
    expect(container.querySelector('[data-action="secret-clear"]')).toHaveTextContent('Clear…');
    const replace = container.querySelector<HTMLButtonElement>('[data-action="secret-replace"]')!;
    expect(replace).toHaveTextContent('Replace');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    await userEvent.click(replace);
    const input = screen.getByLabelText<HTMLInputElement>('New value for Admin password');
    expect(input).toHaveAttribute('type', 'password');
    expect(input).toHaveAttribute('data-secret-input', 'admin_pw');
    expect(input).toHaveAttribute('autocomplete', 'new-password');
    expect(input).toHaveAttribute('placeholder', 'new value');
    expect(input).toHaveFocus();
    expect(input.value).toBe('');
    await userEvent.type(input, TYPED);
    expect(seen.at(-1)).toEqual({ mode: 'replace', value: TYPED });
    // Never in markup: no attribute holds it.
    expect(document.documentElement.outerHTML).not.toContain(TYPED);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    await userEvent.click(container.querySelector('[data-action="secret-undo"]')!);
    expect(container.querySelector('[data-action="secret-undo"]')).toBeNull();
    expect(seen.at(-1)).toEqual({ mode: 'keep' });
    expect(container.querySelector('[data-secret-input]')).toBeNull();
    await userEvent.click(container.querySelector('[data-action="secret-replace"]')!);
    expect(screen.getByLabelText<HTMLInputElement>('New value for Admin password').value).toBe('');

    // Generate: pending until the save, with Undo.
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await userEvent.click(container.querySelector('[data-action="secret-generate"]')!);
    expect(seen.at(-1)).toEqual({ mode: 'generate' });
    expect(container).toHaveTextContent('A new value is generated when you save.');
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(seen.at(-1)).toEqual({ mode: 'keep' });
  });

  it('a secret not set offers Set, no Clear; no Generate without a generator', async () => {
    serveEditors();
    const { container } = renderEditor(
      <SecretEditor o={{ ...pw, generate: undefined }} state={{ set: false }} edit={undefined} onChange={() => {}} />
    );
    expect(await screen.findByText('Not set')).toBeTruthy();
    expect(container.querySelector('[data-action="secret-replace"]')).toHaveTextContent('Set');
    expect(container.querySelector('[data-action="secret-clear"]')).toBeNull();
    expect(container.querySelector('[data-action="secret-generate"]')).toBeNull();
  });

  it('secret: Clear asks with the old words', async () => {
    serveEditors();
    const seen: SecretEdit[] = [];
    const { container } = renderEditor(<HeldSecret state={setState} seen={seen} />);
    const clear = await screen.findByRole('button', { name: 'Clear…' });
    expect(clear).toHaveAttribute('data-action', 'secret-clear');
    expect(clear.className).toMatch(/text-danger-text/);
    await userEvent.click(clear);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Clear Admin password?');
    expect(dialog).toHaveTextContent('The app loses this secret when you save.');
    // The safe choice has the focus; the destructive one is red.
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    const approve = screen.getByRole('button', { name: 'Clear when I save' });
    expect(approve.className).toMatch(/bg-danger/);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(seen).toEqual([]);

    await userEvent.click(screen.getByRole('button', { name: 'Clear…' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Clear when I save' }));
    expect(seen).toEqual([{ mode: 'clear' }]);
    expect(container).toHaveTextContent('Cleared when you save.');
    await userEvent.click(container.querySelector('[data-action="secret-undo"]')!);
    expect(seen.at(-1)).toEqual({ mode: 'keep' });
    expect(container.querySelector('[data-action="secret-clear"]')).toBeTruthy();
  });

  it('a secret typed then unmounted is not in the DOM', async () => {
    serveEditors();
    const seen: SecretEdit[] = [];
    const { container } = renderEditor(<HeldSecret state={setState} seen={seen} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Replace' }));
    await userEvent.type(screen.getByLabelText('New value for Admin password'), TYPED);
    expect(container.querySelector('[data-draft-mode]')).toHaveTextContent('replace');

    // Leaving the field (another tab, a section folded): the typed text goes with it.
    await userEvent.click(screen.getByRole('button', { name: 'toggle' }));
    expect(document.documentElement.outerHTML).not.toContain(TYPED);
    expect(seen.at(-1)).toEqual({ mode: 'keep' });
    expect(container.querySelector('[data-draft-mode]')).toHaveTextContent('keep');
    expect(location.href).not.toContain(TYPED);
    for (const s of [localStorage, sessionStorage]) {
      for (let i = 0; i < s.length; i++) expect(s.getItem(s.key(i)!)).not.toContain(TYPED);
    }

    // Back: the field is closed, and empty when opened again.
    await userEvent.click(screen.getByRole('button', { name: 'toggle' }));
    expect(container.querySelector('[data-secret-input]')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Replace' }));
    expect(screen.getByLabelText<HTMLInputElement>('New value for Admin password').value).toBe('');
  });

  it('every action is disabled while impersonating', async () => {
    serveEditors({}, makeSession({ impersonation: IMPERSONATING }));
    const { container } = renderEditor(<SecretEditor o={pw} state={setState} edit={undefined} onChange={() => {}} />);
    await screen.findByText(/^Set/);
    for (const a of ['secret-replace', 'secret-generate', 'secret-clear']) {
      expect(container.querySelector(`[data-action="${a}"]`)).toBeDisabled();
    }
    expect(container).toHaveTextContent('Read-only while impersonating');
  });
});
