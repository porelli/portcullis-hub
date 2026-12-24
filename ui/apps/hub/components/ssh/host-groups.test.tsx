/**
 * Plan 6 Task 8: <HostGroups> (web/ssh.js renderHostGroups(); mockup (b)
 * Host groups): the rows in words, the built-in all, the detail row of an
 * unmanaged group, the phone cards, and the Delete dialog that shows the
 * refusal (was confirm('Delete host group …? Refused while …')).
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { json } from '../../../../packages/ui/test/session-fixture';
import { EMPTY_PARAMS } from '../access/slots';
import { HostGroups } from './host-groups';
import { mockGroups4 } from './groups-grants.test-fixtures';
import { LAB_TRUST, renderSSH, serveSSH, writes } from './test-helpers';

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

const row = (id: string) => document.querySelector<HTMLElement>(`[data-ssh-hg="${id}"]`)!;
const cells = (id: string) => Array.from(row(id).querySelectorAll('td')).map((td) => td.textContent!.trim());

async function mount() {
  const r = renderSSH(<HostGroups params={EMPTY_PARAMS} go={() => {}} />);
  await waitFor(() => expect(document.querySelectorAll('[data-ssh-hg]')).toHaveLength(4));
  return r;
}

const serve = (routes = {}) =>
  serveSSH({ 'GET /api/ssh/hostgroups': () => json({ host_groups: mockGroups4() }), ...routes });

describe('<HostGroups>', () => {
  it('rows, option words, built-in all and detail row', async () => {
    serve();
    const { container } = await mount();
    expect(Array.from(document.querySelectorAll('thead th')).map((t) => t.textContent!.trim())).toEqual([
      'Host group',
      'Hosts and name patterns',
      'From (source-address)',
      'Options',
      'Grants',
      'Actions',
    ]);
    expect(row('all').tagName).toBe('TR');
    expect(cells('all').slice(0, 5)).toEqual(['allbuilt-inEvery host', 'every host', 'anywhere', 'host certs', '0']);
    expect(cells('web').slice(0, 5)).toEqual(['webWeb servers', 'web-1, web-2', 'anywhere', 'host certsdelegable', '3']);
    expect(cells('db').slice(0, 5)).toEqual(['dbDatabases', 'db-1', '10.0.0.0/8 · VPN only', 'host certs', '1']);
    expect(cells('lab').slice(0, 5)).toEqual([
      'labLab machines',
      'build-1, nas, old-pi · *.lab.example.org',
      '192.0.2.0/24',
      'no host certsshared accounts',
      '1',
    ]);
    // Who can reach… and Edit… on every row; Delete (in ⋯) never on all.
    expect(within(row('all')).getByRole('button', { name: 'Who can reach all…' })).toBeTruthy();
    expect(within(row('all')).getByRole('button', { name: 'Edit all…' })).toBeTruthy();
    expect(within(row('all')).queryByRole('button', { name: 'More actions for all' })).toBeNull();
    expect(within(row('lab')).getByRole('button', { name: 'More actions for lab' })).toBeTruthy();

    // Only lab has a detail row (patterns and hints; web's and db's trust
    // commands alone don't count): its trust command, as text, and the hints.
    expect(document.querySelectorAll('[data-ssh-hg-detail]')).toHaveLength(1);
    const d = document.querySelector<HTMLElement>('[data-ssh-hg-detail="lab"]')!;
    expect(d.querySelector('details, summary')).toBeNull();
    expect(d.textContent).not.toContain('About lab');
    expect(d.textContent).toContain('Unmanaged hosts in lab: run once on each');
    expect(d.querySelector('[data-ssh-trust="lab"]')!.textContent).toBe(LAB_TRUST);
    expect(d.textContent).toContain('Account names to create by hand on them: anna, bob, builder');
    expect(within(d).getByRole('button', { name: 'Copy the trust command for lab' })).toBeTruthy();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('detail row: hints alone or patterns alone count, a trust command alone does not', async () => {
    const base = mockGroups4()[1]!;
    serveSSH({
      'GET /api/ssh/hostgroups': () =>
        json({
          host_groups: [
            { ...base, id: 'h-only', hints: ['anna'] },
            { ...base, id: 'p-only', patterns: ['*.lan'] },
            { ...base, id: 't-only' },
            { ...base, id: 'none', trust_command: '' },
          ],
        }),
    });
    await mount();
    expect(Array.from(document.querySelectorAll('[data-ssh-hg-detail]')).map((d) => d.getAttribute('data-ssh-hg-detail'))).toEqual([
      'h-only',
      'p-only',
    ]);
    expect(document.querySelector('[data-ssh-hg-detail="h-only"]')!.textContent).toContain(
      'Account names to create by hand on them: anna'
    );
  });

  it('phone: cards as drawn', async () => {
    stubWide(false);
    serve();
    const { container } = await mount();
    const card = row('db');
    expect(card.tagName).not.toBe('TR');
    expect(card.textContent).toContain('from 10.0.0.0/8 · VPN only · 1 grant');
    expect(row('all').textContent).toContain('from anywhere · 0 grants');
    expect(row('lab').querySelector('[data-ssh-trust="lab"]')!.textContent).toBe(LAB_TRUST);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('delete of a group in use is refused in the dialog', async () => {
    const sent = serve();
    const { baseElement } = await mount();
    await userEvent.click(within(row('lab')).getByRole('button', { name: 'More actions for lab' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: /Delete…/ }));
    const dlg = await screen.findByRole('dialog', { name: 'Delete host group lab?' });
    expect(dlg.textContent).toContain("It can't be deleted while grants or hosts use it.");
    expect(dlg.textContent).toContain(
      'Refused: lab is used by 1 grant (lab-users) and 3 hosts (build-1, nas, old-pi). Move or remove them first.'
    );
    // The footer's Close (the dialog's own X is also named Close).
    const close = within(dlg).getAllByRole('button', { name: 'Close' })[0]!;
    expect(close.textContent).toBe('Close');
    expect(document.activeElement).toBe(close);
    expect((within(dlg).getByRole('button', { name: 'Delete lab' }) as HTMLButtonElement).disabled).toBe(true);
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);
    await userEvent.click(close);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(sent)).toEqual([]);
  });

  it('a group not in use: red Delete; the server in_use answer shows the refusal', async () => {
    const groups = mockGroups4();
    groups.push({ ...groups[1]!, id: 'spare', label: 'Spare', hosts: [], grants: 0, grant_ids: [] });
    let deleted = false;
    const sent = serveSSH({
      'GET /api/ssh/hostgroups': () =>
        json({
          host_groups: deleted
            ? groups.map((g) => (g.id === 'spare' ? { ...g, grants: 1, grant_ids: ['late'] } : g))
            : groups,
        }),
      'DELETE /api/ssh/hostgroups/spare': () => {
        deleted = true;
        return new Response('ssh: host group spare is in use', {
          status: 409,
          headers: { 'Content-Type': 'text/plain', 'X-Portcullis-Error-Kind': 'in_use' },
        });
      },
    });
    renderSSH(<HostGroups params={EMPTY_PARAMS} go={() => {}} />);
    await waitFor(() => expect(document.querySelectorAll('[data-ssh-hg]')).toHaveLength(5));
    await userEvent.click(within(row('spare')).getByRole('button', { name: 'More actions for spare' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: /Delete…/ }));
    const dlg = await screen.findByRole('dialog', { name: 'Delete host group spare?' });
    expect(dlg.textContent).not.toContain('Refused');
    expect(document.activeElement).toBe(within(dlg).getByRole('button', { name: 'Cancel' }));
    const del = within(dlg).getByRole('button', { name: 'Delete spare' }) as HTMLButtonElement;
    expect(del.disabled).toBe(false);
    expect(del.className).toContain('danger');
    await userEvent.click(del);
    await waitFor(() =>
      expect(dlg.textContent).toContain('Refused: spare is used by 1 grant (late). Move or remove them first.')
    );
    expect(writes(sent).map((w) => `${w.method} ${w.path}`)).toEqual(['DELETE /api/ssh/hostgroups/spare']);
    expect((within(dlg).getByRole('button', { name: 'Delete spare' }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(dlg).getAllByRole('button', { name: 'Close' })[0]!.textContent).toBe('Close');
  });

  it('Who can reach… opens the sheet on the host group', async () => {
    const sent = serve({ 'GET /api/ssh/hostgroups/web/access': () => json({ rows: [] }) });
    await mount();
    await userEvent.click(within(row('web')).getByRole('button', { name: 'Who can reach web…' }));
    await screen.findByRole('dialog', { name: 'Who can reach web' });
    await waitFor(() => expect(sent.some((s) => s.path === '/api/ssh/hostgroups/web/access')).toBe(true));
  });
});
