/**
 * Plan 9b Task 6: Reset password… (TestPasswordActionCopy): generate or
 * set; another administrator needs the typed name; the hint in both
 * wordings; the typed password is dropped on close.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { ShownOnceBox } from '@portcullis/ui';
import { json, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';
import { PasswordHint, PasswordSheet, passwordHint } from './password-sheet';
import { SESSIONS } from '../../test/person-fixtures';

const AXE_RULES = { rules: { 'color-contrast': { enabled: false } } };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Harness({ otherAdmin, boxes }: { otherAdmin: boolean; boxes: ShownOnceBox[] }) {
  const [open, setOpen] = React.useState(true);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        reopen
      </button>
      <PasswordSheet
        user="bob"
        otherAdmin={otherAdmin}
        passwordOn={false}
        open={open}
        onOpenChange={setOpen}
        onSecret={(b) => boxes.push(b)}
      />
    </>
  );
}

describe('<PasswordSheet>', () => {
  it('generate or set; an administrator needs the typed name; the hint in both wordings', async () => {
    expect(passwordHint('bob', true)).toBe(
      'Reset password… sets bob’s LLDAP password. It signs in to Portcullis only while Password is on; apps that check LDAP passwords use it either way.'
    );
    expect(passwordHint('bob', false)).toBe(
      'Reset password… sets bob’s LLDAP password. It signs in to Portcullis only while Password is on (it is off now: Hub → Settings → Sign-in); apps that check LDAP passwords use it either way.'
    );
    expect(render(<PasswordHint user="<b>x</b>" passwordOn />).container.querySelector('[data-pw-hint] b')).toBeNull();
    cleanup();

    const bodies: unknown[] = [];
    mockApi({
      'GET /api/session': () => json(SESSIONS.alice),
      'POST /api/directory/users/bob/password': async (r) => {
        const b = (await r.json()) as Record<string, unknown>;
        bodies.push(b);
        return b.generate ? json({ password: 'Gen-3rated-Pw!' }) : json({});
      },
    });
    const boxes: ShownOnceBox[] = [];
    const user = userEvent.setup();
    renderWithSession(<Harness otherAdmin={false} boxes={boxes} />);
    let dlg = await screen.findByRole('dialog', { name: 'Reset the password of bob' });
    expect(dlg).toHaveTextContent('it is off now: Hub → Settings → Sign-in');
    expect(dlg.querySelector('#pw-typed')).toBeNull();
    expect((await axe(dlg, AXE_RULES)).violations).toEqual([]);

    // Generate: the password goes to the shown-once box.
    const go = () => dlg.querySelector<HTMLButtonElement>('[data-act="password"]')!;
    await waitFor(() => expect(go()).not.toBeDisabled());
    await user.click(go());
    await waitFor(() => expect(boxes).toHaveLength(1));
    expect(bodies[0]).toEqual({ generate: true });
    expect(boxes[0]).toMatchObject({ title: 'Password for bob: copy it now', value: 'Gen-3rated-Pw!' });
    expect(screen.queryByRole('dialog')).toBeNull();

    // Set one: too short is refused here; a long one is sent.
    await user.click(screen.getByRole('button', { name: 'reopen' }));
    dlg = await screen.findByRole('dialog');
    await user.click(screen.getByRole('radio', { name: 'Set one' }));
    const pw = dlg.querySelector<HTMLInputElement>('#pw-new')!;
    await user.type(pw, 'short');
    await user.click(go());
    expect(dlg.querySelector('[role="alert"]')).toHaveTextContent('A password is 12 to 128 characters.');
    expect(bodies).toHaveLength(1);

    // Cancel drops what was typed.
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'reopen' }));
    dlg = await screen.findByRole('dialog');
    expect(dlg.querySelector<HTMLInputElement>('#pw-new')!.value).toBe('');
    await user.click(screen.getByRole('radio', { name: 'Set one' }));
    await user.type(dlg.querySelector<HTMLInputElement>('#pw-new')!, 'correct horse battery');
    await user.click(go());
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1]).toEqual({ password: 'correct horse battery' });
    expect(boxes).toHaveLength(1);
    cleanup();

    // Another administrator: the note and the typed name, sent as confirm.
    renderWithSession(<Harness otherAdmin boxes={boxes} />);
    dlg = await screen.findByRole('dialog');
    expect(dlg.querySelector('[role="note"]')).toHaveTextContent(
      'bob is an administrator: you are about to take over their password.'
    );
    await waitFor(() => expect(dlg.querySelector('#pw-typed')).not.toBeNull());
    expect(go()).toBeDisabled();
    await user.type(dlg.querySelector<HTMLInputElement>('#pw-typed')!, 'bo');
    expect(go()).toBeDisabled();
    // Submitting the form with the wrong name sends nothing (not only the button is gated).
    fireEvent.submit(dlg.querySelector('form')!);
    await new Promise((r) => setTimeout(r, 20));
    expect(bodies).toHaveLength(2);
    await user.type(dlg.querySelector<HTMLInputElement>('#pw-typed')!, 'b');
    await user.click(go());
    await waitFor(() => expect(bodies).toHaveLength(3));
    expect(bodies[2]).toEqual({ generate: true, confirm: 'bob' });
  });
});
