/**
 * Plan 9b Task 6: Send setup link…: the link goes to the shown-once box
 * once and nothing keeps it (no cache, no storage, gone from the DOM
 * when the box is dropped).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as React from 'react';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { ShownOnceSecret, type ShownOnceBox } from '@portcullis/ui';
import { json, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';
import { SetupLinkDialog } from './setup-link-dialog';
import { SESSIONS } from '../../test/person-fixtures';

const AXE_RULES = { rules: { 'color-contrast': { enabled: false } } };
const LINK = 'https://people.example.org/invite/S3CR3T';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Harness({ done }: { done: () => void }) {
  const [open, setOpen] = React.useState(true);
  const [box, setBox] = React.useState<ShownOnceBox | null>(null);
  return (
    <>
      {box && <ShownOnceSecret {...box} onDone={() => setBox(null)} />}
      <SetupLinkDialog
        user="bob"
        authenticatorOn={false}
        open={open}
        onOpenChange={setOpen}
        onSecret={setBox}
        onDone={done}
      />
    </>
  );
}

describe('<SetupLinkDialog>', () => {
  it('the link shown once and dropped', async () => {
    let body: unknown;
    let calls = 0;
    mockApi({
      'GET /api/session': () => json(SESSIONS.alice),
      'POST /api/directory/users/bob/invite': async (r) => {
        calls++;
        body = await r.json();
        return json({ invite: { url: LINK, expires_at: '2026-12-23T12:00:00Z' } });
      },
    });
    const done = vi.fn();
    const user = userEvent.setup();
    const r = renderWithSession(<Harness done={done} />);
    const dlg = await screen.findByRole('dialog', { name: 'Send a setup link to bob' });
    // No authenticator method: no box.
    expect(dlg.querySelector('[data-pp-invite-auth]')).toBeNull();
    expect(document.activeElement).toHaveTextContent('Cancel');
    expect((await axe(dlg, AXE_RULES)).violations).toEqual([]);
    const go = dlg.querySelector<HTMLButtonElement>('[data-act="invite-go"]')!;
    await waitFor(() => expect(go).not.toBeDisabled());
    await user.click(go);
    await waitFor(() => expect(document.querySelector<HTMLInputElement>('#pd-secret-value')?.value).toBe(LINK));
    expect(body).toEqual({});
    expect(calls).toBe(1);
    expect(done).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(r.container).toHaveTextContent('One-time setup link for bob: send it to them now');
    expect(r.container).toHaveTextContent('Expires 23 Dec 2026, 13:00');
    expect(sessionStorage.length + localStorage.length).toBe(0);

    // Done drops it.
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(document.querySelector('#pd-secret-value')).toBeNull();
    expect(document.body.innerHTML).not.toContain('S3CR3T');
  });
});
