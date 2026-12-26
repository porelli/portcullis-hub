/**
 * Plan 9b Task 6: the account actions (the old userAction): Remove
 * authenticator apps… is typed; Remove all passkeys… hands the new link
 * (or an administrator's server command) to the shown-once box; Send
 * setup link… with the authenticator box (TestDirectoryTOTPActions).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as React from 'react';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TypedConfirmProvider, type ShownOnceBox } from '@portcullis/ui';
import { json, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';
import { PersonActions } from './person-actions';
import { SetupLinkDialog } from './setup-link-dialog';
import { ALL_HELP, signinView } from '../../test/signin-fixtures';
import { SESSIONS, findEl } from '../../test/person-fixtures';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('<PersonActions>', () => {
  it('remove authenticators typed; setup link with the authenticator box', async () => {
    const bodies: Record<string, unknown> = {};
    mockApi({
      'GET /api/session': () => json(SESSIONS.alice),
      'POST /api/directory/users/bob/remove-authenticators': async (r) => {
        bodies.auth = await r.json();
        return json({ count: 1 });
      },
      'POST /api/directory/users/bob/remove-passkeys': async (r) => {
        bodies.pk = await r.json();
        return json({
          count: 2,
          invite: { url: 'https://people.example.org/invite/T0K3N', expires_at: '2026-12-23T12:00:00Z' },
        });
      },
      'POST /api/directory/users/bob/invite': async (r) => {
        bodies.invite = await r.json();
        return json({ invite: { url: 'https://people.example.org/invite/L1NK', expires_at: '2026-12-23T12:00:00Z' } });
      },
    });
    const boxes: ShownOnceBox[] = [];
    const changed = vi.fn();
    const user = userEvent.setup();
    function Harness() {
      const [open, setOpen] = React.useState(false);
      return (
        <TypedConfirmProvider>
          <PersonActions
            user="bob"
            admin={false}
            can={ALL_HELP}
            methods={signinView().methods}
            onSetupLink={() => setOpen(true)}
            onSecret={(b) => boxes.push(b)}
            onChanged={changed}
          />
          <SetupLinkDialog
            user="bob"
            authenticatorOn
            open={open}
            onOpenChange={setOpen}
            onSecret={(b) => boxes.push(b)}
          />
        </TypedConfirmProvider>
      );
    }
    const r = renderWithSession(<Harness />);

    // Remove authenticator apps…: approve only with the typed name.
    const ra = await findEl(r.container, '[data-act="reset-authenticators"]');
    await waitFor(() => expect(ra).not.toBeDisabled());
    await user.click(ra);
    const dlg = await screen.findByRole('dialog', { name: 'Remove bob’s authenticator apps?' });
    const approve = dlg.querySelector<HTMLButtonElement>('#cf-approve')!;
    expect(approve).toHaveTextContent('Remove 1 authenticator app');
    expect(approve).toBeDisabled();
    await user.type(dlg.querySelector<HTMLInputElement>('#cf-typed')!, 'Bob');
    expect(approve).toBeDisabled();
    await user.clear(dlg.querySelector<HTMLInputElement>('#cf-typed')!);
    await user.type(dlg.querySelector<HTMLInputElement>('#cf-typed')!, 'bob');
    await user.click(approve);
    await waitFor(() => expect(bodies.auth).toEqual({ confirm: 'bob' }));
    await waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
    expect(boxes).toEqual([]);

    // Remove all passkeys…: typed; the new link goes to the box.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click(r.container.querySelector<HTMLElement>('[data-act="reset-passkeys"]')!);
    const pk = await screen.findByRole('dialog', { name: 'Remove all of bob’s passkeys?' });
    expect(pk).toHaveTextContent('Blue key · YubiKey 5C');
    await user.type(pk.querySelector<HTMLInputElement>('#cf-typed')!, 'bob');
    await user.click(pk.querySelector<HTMLButtonElement>('#cf-approve')!);
    await waitFor(() => expect(boxes).toHaveLength(1));
    expect(bodies.pk).toEqual({ confirm: 'bob', invite: true });
    expect(boxes[0]).toMatchObject({
      title: 'One-time setup link for bob: send it to them now',
      value: 'https://people.example.org/invite/T0K3N',
    });

    // Send setup link…: the authenticator box adds {authenticator: true}.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click(r.container.querySelector<HTMLElement>('[data-act="invite"]')!);
    const inv = await screen.findByRole('dialog', { name: 'Send a setup link to bob' });
    await user.click(inv.querySelector<HTMLElement>('[data-pp-invite-auth]')!);
    await user.click(inv.querySelector<HTMLElement>('[data-act="invite-go"]')!);
    await waitFor(() => expect(boxes).toHaveLength(2));
    expect(bodies.invite).toEqual({ authenticator: true });
    expect(boxes[1]!.value).toBe('https://people.example.org/invite/L1NK');
  });

  it('an administrator gets the server command, not a link', async () => {
    let body: unknown;
    mockApi({
      'GET /api/session': () => json(SESSIONS.alice),
      'POST /api/directory/users/bob/remove-passkeys': async (r) => {
        body = await r.json();
        return json({ count: 1 });
      },
    });
    const boxes: ShownOnceBox[] = [];
    const user = userEvent.setup();
    const r = renderWithSession(
      <TypedConfirmProvider>
        <PersonActions
          user="bob"
          admin
          serverInvite="./portcullis invite bob"
          can={{ remove_passkeys: true }}
          methods={[]}
          onSetupLink={() => {}}
          onSecret={(b) => boxes.push(b)}
          onChanged={() => {}}
        />
      </TypedConfirmProvider>
    );
    const b = await findEl(r.container, '[data-act="reset-passkeys"]');
    expect(r.container.querySelector('[data-act="invite"]')).toBeNull();
    await waitFor(() => expect(b).not.toBeDisabled());
    await user.click(b);
    const dlg = await screen.findByRole('dialog');
    expect(dlg).toHaveTextContent('bob is an administrator: they get no link from the Hub.');
    await user.type(dlg.querySelector<HTMLInputElement>('#cf-typed')!, 'bob');
    await user.click(dlg.querySelector<HTMLButtonElement>('#cf-approve')!);
    await waitFor(() => expect(boxes).toHaveLength(1));
    expect(body).toEqual({ confirm: 'bob', invite: false });
    expect(boxes[0]).toMatchObject({ value: './portcullis invite bob' });
  });
});
