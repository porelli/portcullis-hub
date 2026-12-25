/**
 * Plan 6 Task 8: <Grants> (web/ssh.js renderGrants(); mockup (b) Grants):
 * the rows with the server's privileged badge and why, the footer, the
 * phone cards, the empty line, and Delete (was confirm('Delete this
 * grant? …')) with its three buttons.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { json } from '../../../../packages/ui/test/session-fixture';
import { EMPTY_PARAMS } from '../access/slots';
import { Grants } from './grants';
import { mockGrants, mockGroups4 } from './groups-grants.test-fixtures';
import { renderSSH, serveSSH, writes } from './test-helpers';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/access',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const row = (id: string) => document.querySelector<HTMLElement>(`[data-ssh-grant="${id}"]`)!;
const cells = (id: string) => Array.from(row(id).querySelectorAll('td')).map((td) => td.textContent!.trim());

const serve = (routes = {}) =>
  serveSSH({
    'GET /api/ssh/grants': () => json({ grants: mockGrants() }),
    'GET /api/ssh/hostgroups': () => json({ host_groups: mockGroups4() }),
    ...routes,
  });

async function mount(go = vi.fn()) {
  const r = renderSSH(<Grants params={EMPTY_PARAMS} go={go} />);
  await waitFor(() => expect(document.querySelectorAll('[data-ssh-grant]')).toHaveLength(5));
  return { ...r, go };
}

const FOOTER =
  'A grant gives the members of one group short-lived certificates for one host group. Privileged = full sudo, the root account, port forwarding or agent forwarding.';

describe('<Grants>', () => {
  it('rows with privileged badge and why', async () => {
    serve();
    const { container } = await mount();
    expect(Array.from(document.querySelectorAll('thead th')).map((t) => t.textContent!.trim())).toEqual([
      'Group',
      'Host group',
      'Accounts',
      'sudo',
      'Certificate lifetime',
      'Forwarding',
      'Privileged',
      'Actions',
    ]);
    expect(row('family-ssh').tagName).toBe('TR');
    expect(cells('family-ssh').slice(0, 7)).toEqual(['family-ssh', 'web', 'own account', '—', '8 h', '—', '']);
    expect(cells('deployers').slice(0, 7)).toEqual(['deployers', 'web', 'deploy', '—', '4 h', '—', '']);
    expect(cells('web-admins').slice(0, 7)).toEqual(['web-admins', 'web', 'own account', 'sudo', '2 h', '—', 'privilegedfull sudo']);
    expect(cells('admins-root').slice(0, 7)).toEqual([
      'admins-root',
      'all',
      'root',
      '—',
      '1 h',
      'agent',
      'privilegedroot account, agent forwarding',
    ]);
    // Port forwarding alone is privileged on the server (ruling 2026-12-24).
    expect(cells('lab-users').slice(0, 7)).toEqual([
      'lab-users',
      'lab',
      'own account, builder',
      '—',
      '8 h (default)',
      'ports',
      'privilegedport forwarding',
    ]);
    const badge = within(row('web-admins')).getByText('privileged');
    expect(badge.className).toContain('bg-warn');
    expect(document.querySelector('[data-ssh-grants-footer]')!.textContent).toBe(FOOTER);
    expect(within(row('web-admins')).getByRole('button', { name: 'Edit web-admins…' })).toBeTruthy();
    expect(within(row('web-admins')).getByRole('button', { name: 'Delete web-admins…' })).toBeTruthy();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('phone cards; empty: No grants yet.', async () => {
    stubWide(false);
    serve();
    const { container } = await mount();
    expect(row('family-ssh').tagName).not.toBe('TR');
    expect(row('family-ssh').textContent).toContain('family-ssh → web');
    expect(row('family-ssh').textContent).toContain('own account · 8 h');
    expect(row('admins-root').textContent).toContain('root · 1 h · forwarding: agent');
    expect(row('admins-root').textContent).toContain('privileged');
    expect(row('admins-root').textContent).toContain('root account, agent forwarding');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    cleanup();
    serveSSH({ 'GET /api/ssh/grants': () => json({ grants: [] }) });
    renderSSH(<Grants params={EMPTY_PARAMS} go={() => {}} />);
    expect(await screen.findByText('No grants yet.')).toBeTruthy();
  });

  it('delete with three buttons; Delete and open Certificates routes there', async () => {
    const sent = serve({ 'DELETE /api/ssh/grants/family-ssh': () => new Response(null, { status: 204 }) });
    const { baseElement, go } = await mount();
    await userEvent.click(within(row('family-ssh')).getByRole('button', { name: 'Delete family-ssh…' }));
    const dlg = await screen.findByRole('dialog', { name: 'Delete the grant family-ssh → web?' });
    expect(dlg.textContent).toContain(
      'Its certificates keep working until they expire (at most 8 h). To end them now, revoke them under Certificates.'
    );
    const buttons = within(dlg)
      .getAllByRole('button')
      .map((b) => b.textContent!.trim())
      .filter((t) => t !== 'Close');
    expect(buttons).toEqual(['Cancel', 'Delete and open Certificates', 'Delete the grant']);
    expect(document.activeElement).toBe(within(dlg).getByRole('button', { name: 'Cancel' }));
    expect(within(dlg).getByRole('button', { name: 'Delete the grant' }).className).toContain('danger');
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);
    await userEvent.click(within(dlg).getByRole('button', { name: 'Delete and open Certificates' }));
    await waitFor(() => expect(go).toHaveBeenCalledWith({ section: 'ssh', sub: 'certs' }));
    expect(writes(sent).map((w) => `${w.method} ${w.path}`)).toEqual(['DELETE /api/ssh/grants/family-ssh']);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('Delete the grant deletes and stays; a refusal stays in the dialog', async () => {
    let n = 0;
    const sent = serve({
      'DELETE /api/ssh/grants/deployers': () =>
        ++n === 1
          ? new Response('ssh: try again', { status: 500, headers: { 'Content-Type': 'text/plain' } })
          : new Response(null, { status: 204 }),
    });
    const { go } = await mount();
    await userEvent.click(within(row('deployers')).getByRole('button', { name: 'Delete deployers…' }));
    const dlg = await screen.findByRole('dialog', { name: 'Delete the grant deployers → web?' });
    await userEvent.click(within(dlg).getByRole('button', { name: 'Delete the grant' }));
    expect((await within(dlg).findByRole('alert')).textContent).toBe('ssh: try again');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Delete the grant' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(go).not.toHaveBeenCalled();
    expect(writes(sent)).toHaveLength(2);
  });
});
