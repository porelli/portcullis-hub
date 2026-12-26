/**
 * Plan 9d Task 3: Setup's Permissions card (the old permission rows and
 * perm-save): the select and its options, Save on change, the PUT and the
 * toast; a grant to a group no longer eligible stays shown; a refusal
 * sits under its row; phone cards.
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { json } from '../../../../packages/ui/test/session-fixture';
import { dirView } from '../../test/dir-fixture';
import { AXE, renderSetup, serveSetup, stubWide } from '../../test/setup-harness';
import { PermsCard } from './perms-card';
import { useDirectory } from '@portcullis/ui';

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function Live() {
  const q = useDirectory();
  if (!q.data) return null;
  return <PermsCard groups={q.data.groups || []} permissions={q.data.permissions || {}} />;
}

const sel = (id: string) => document.querySelector(`select[data-perm="${id}"]`) as HTMLSelectElement;
const saveOf = (id: string) =>
  document.querySelector(`button[data-act="perm-save"][data-perm="${id}"]`) as HTMLButtonElement;

describe('PermsCard', () => {
  it('select, Save on change, PUT and toast', async () => {
    let permissions: Record<string, string> = {
      edit_details: 'helpers',
      sign_in_help: 'helpers',
      ssh_access: 'helpers',
    };
    const api = serveSetup(
      {
        'PUT /api/directory/permissions/invite': async (req) => {
          permissions = { ...permissions, invite: ((await req.json()) as { group: string }).group };
          return json({ status: 'saved' });
        },
      },
      { view: () => dirView({ permissions }) }
    );
    const r = renderSetup(<Live />);
    await screen.findByRole('heading', { level: 2, name: 'Permissions' });
    expect(r.container.querySelector('#pd-perms-h')).toHaveTextContent('Permissions');
    expect([...r.container.querySelectorAll('select[data-perm]')].map((s) => s.getAttribute('data-perm'))).toEqual([
      'edit_details',
      'invite',
      'remove',
      'sign_in_help',
      'ssh_access',
    ]);
    expect(sel('invite').id).toBe('pd-perm-invite');
    expect(screen.getByLabelText('Invite people')).toBe(sel('invite'));
    expect([...sel('invite').options].map((o) => o.textContent)).toEqual([
      'nobody',
      'family',
      'helpers',
      'office_milan (rule-based)',
      'users_nextcloud-family (rule-based)',
    ]);
    expect(sel('invite').value).toBe('');
    expect(saveOf('invite')).toBeDisabled();
    expect(r.container).toHaveTextContent('setup link, remove passkeys, revoke certificates');
    expect((await axe(r.container, AXE)).violations).toEqual([]);

    await userEvent.selectOptions(sel('invite'), 'helpers');
    expect(saveOf('invite')).toBeEnabled();
    await userEvent.selectOptions(sel('invite'), '');
    expect(saveOf('invite')).toBeDisabled();
    await userEvent.selectOptions(sel('invite'), 'helpers');
    await userEvent.click(saveOf('invite'));
    expect(await screen.findByText('Permission saved')).toBeInTheDocument();
    expect(api.writes()).toEqual([
      { method: 'PUT', path: '/api/directory/permissions/invite', body: { group: 'helpers' } },
    ]);
    await waitFor(() => expect(saveOf('invite')).toBeDisabled());
    expect(sel('invite').value).toBe('helpers');
  });

  it('a grant no longer eligible stays shown; a refusal sits under its row', async () => {
    serveSetup(
      {
        'PUT /api/directory/permissions/remove': () =>
          new Response('group lldap_admin cannot hold a permission', { status: 400 }),
      },
      { view: () => dirView({ permissions: { remove: 'office_old' } }) }
    );
    renderSetup(<Live />);
    await screen.findByRole('heading', { level: 2, name: 'Permissions' });
    expect(sel('remove').value).toBe('office_old');
    expect(sel('remove').selectedOptions[0]!.textContent).toBe('office_old (not eligible)');
    expect(saveOf('remove')).toBeDisabled();
    await userEvent.selectOptions(sel('remove'), 'family');
    await userEvent.click(saveOf('remove'));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('group lldap_admin cannot hold a permission');
    expect(sel('remove').getAttribute('aria-describedby')).toContain(alert.id);
    expect(sel('remove').value).toBe('family');
  });

  it('phone: cards with a full-width select', async () => {
    stubWide(false);
    serveSetup();
    const r = renderSetup(<Live />);
    await screen.findByRole('heading', { level: 2, name: 'Permissions' });
    expect(r.container.querySelector('table')).toBeNull();
    const items = r.container.querySelectorAll('li');
    expect(items).toHaveLength(5);
    expect(sel('ssh_access').className).toContain('w-full');
    expect(within(items[4] as HTMLElement).getByText('SSH access')).toBeInTheDocument();
    expect((await axe(r.container, AXE)).violations).toEqual([]);
  });
});
