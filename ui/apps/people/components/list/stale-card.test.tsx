/**
 * Plan 9a Task 3: the stale Keycloak record's removal (was a prompt()): a
 * typed dialog with Cancel focused; Remove stays disabled until the whole
 * name is typed; Cancel sends nothing; the DELETE carries {confirm}; a
 * refusal shows in the dialog.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { StaleCard } from './stale-card';
import { directory } from '../../test/people-data';
import { AXE_RULES, renderPeople, serve, stubWide } from '../../test/render-people';
import { json } from '../../../../packages/ui/test/session-fixture';

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const STALE = directory().stale_keycloak!;

describe('<StaleCard>', () => {
  it('typed removal; Cancel sends nothing', async () => {
    let refuse = true;
    const api = serve('alice', {
      'DELETE /api/directory/keycloak-stale/oldtom': () =>
        refuse
          ? new Response('Keycloak is down', { status: 502, headers: { 'Content-Type': 'text/plain' } })
          : json({ status: 'removed' }),
    });
    const { container } = renderPeople(<StaleCard stale={STALE} />);
    expect(await screen.findByText('Stale Keycloak records')).toBeInTheDocument();
    expect(screen.getByText('7c1e5d20-4b8e-4f0a-9d13-2a5bce01a903')).toBeInTheDocument();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    const btn = document.querySelector('[data-act="remove-stale"][data-user="oldtom"]') as HTMLElement;

    await userEvent.click(btn);
    let dlg = await screen.findByRole('dialog', { name: 'Remove the stale Keycloak copy of oldtom?' });
    expect(within(dlg).getByText(/This deletes only the Keycloak copy; nothing else changes\./)).toBeInTheDocument();
    // Plan 2's typed dialog focuses the name box; Remove is disabled until it matches.
    expect(within(dlg).getByRole('textbox')).toHaveFocus();
    expect(within(dlg).getByRole('button', { name: 'Remove the copy' })).toBeDisabled();
    await userEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.writes()).toEqual([]);

    await userEvent.click(btn);
    dlg = await screen.findByRole('dialog');
    const input = within(dlg).getByRole('textbox');
    const remove = within(dlg).getByRole('button', { name: 'Remove the copy' });
    await userEvent.type(input, 'oldt');
    expect(remove).toBeDisabled();
    await userEvent.type(input, 'om');
    expect(remove).toBeEnabled();
    await userEvent.click(remove);
    // A refusal stays in the dialog.
    expect(await within(dlg).findByRole('alert')).toHaveTextContent('Keycloak is down');
    refuse = false;
    await userEvent.click(within(dlg).getByRole('button', { name: 'Remove the copy' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.writes().map((w) => [w.method, w.path, w.body])).toEqual([
      ['DELETE', '/api/directory/keycloak-stale/oldtom', { confirm: 'oldtom' }],
      ['DELETE', '/api/directory/keycloak-stale/oldtom', { confirm: 'oldtom' }],
    ]);
    expect(await screen.findByText('Removed the Keycloak copy of oldtom')).toBeInTheDocument();
  });
});
