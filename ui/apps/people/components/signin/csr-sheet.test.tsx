import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { json, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';
import { CSRSheet, csrCommands } from './csr-sheet';
import { signinView } from '../../test/signin-fixtures';
import { SESSIONS } from '../../test/person-fixtures';

const cancel = vi.fn();
vi.mock('@portcullis/ui', async (orig) => {
  const m = await orig<typeof import('@portcullis/ui')>();
  return {
    ...m,
    cancelFreshAuth: () => {
      cancel();
      m.cancelFreshAuth();
    },
  };
});

const AXE_RULES = { rules: { 'color-contrast': { enabled: false } } };
const CSR = '-----BEGIN CERTIFICATE REQUEST-----\nMIHz\n-----END CERTIFICATE REQUEST-----';

afterEach(() => {
  cleanup();
  cancel.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('<CSRSheet>', () => {
  it('commands, request check, fresh sign-in inside the click', async () => {
    mockApi({ 'GET /api/session': () => json(SESSIONS.alice) });
    const issued: unknown[] = [];
    const closed: boolean[] = [];
    const view = signinView();
    const user = userEvent.setup();
    renderWithSession(
      <CSRSheet
        mode="person"
        user="bob"
        open
        onOpenChange={(o) => closed.push(o)}
        freshAuth={view.fresh_auth}
        freshProblem=""
        onIssue={async (b) => {
          issued.push(b);
          return {
            serial: '7E00B1C5',
            not_after: '2027-12-22T00:00:00Z',
            certificate: '-----BEGIN CERTIFICATE-----\nX\n-----END CERTIFICATE-----',
          };
        }}
      />
    );
    const dlg = await screen.findByRole('dialog', { name: 'Issue a YubiKey certificate for bob' });
    expect(dlg).toHaveTextContent('Slot 9a, touch policy cached');
    expect(dlg.querySelector('[data-msi-cmds]')!.textContent).toBe(csrCommands('person', 'bob'));
    expect(csrCommands('person', 'bob')).toContain('--subject "CN=bob"');
    expect(csrCommands('self', 'bob')).toMatch(/^ykman piv keys export 9a/);
    const csr = dlg.querySelector<HTMLTextAreaElement>('#msi-csr')!;
    expect(csr).toHaveAttribute('data-msi-csr');
    expect((await axe(dlg, AXE_RULES)).violations).toEqual([]);

    // Not a request: the words, no popup.
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    await user.type(csr, 'hello');
    await user.click(dlg.querySelector<HTMLElement>('[data-msi-act="yk-issue-go"]')!);
    expect(dlg.querySelector('[data-msi-pstatus]')).toHaveTextContent('Paste the request from /tmp/request.csr.');
    expect(open).not.toHaveBeenCalled();

    // A request: the popup opens inside the click.
    await user.clear(csr);
    csr.focus();
    await user.paste(CSR);
    const btn = dlg.querySelector<HTMLElement>('[data-msi-act="yk-issue-go"]')!;
    let openedInClick = false;
    // window's bubble listener runs after React's root handler, in the same event.
    const seen = (ev: Event) => {
      if (ev.target === btn) openedInClick = open.mock.calls.length > 0;
    };
    window.addEventListener('click', seen);
    await user.click(btn);
    window.removeEventListener('click', seen);
    expect(openedInClick).toBe(true);
    // A blank popup, opened synchronously; the opener navigates it later.
    expect(open).toHaveBeenCalledTimes(1);

    // Cancel drops the flow.
    await user.click(dlg.querySelector<HTMLElement>('[data-msi-act="panel-close"]')!);
    expect(cancel).toHaveBeenCalled();
    expect(closed).toEqual([false]);
    expect(issued).toEqual([]);
  });
});
