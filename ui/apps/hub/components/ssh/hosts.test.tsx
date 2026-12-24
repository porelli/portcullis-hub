/**
 * Plan 6 Task 7: <Hosts> (web/ssh.js renderHosts(); Access mockup (a)):
 * the rows in words, the detail rows (notes, findings, an unmanaged host's
 * trust command with Copy), the phone cards and the ⋯ bottom sheet.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { cancelFreshAuth } from '@portcullis/ui';
import { AXE_RULES, linkHref, stubWide } from '../../test/test-render';
import { json } from '../../../../packages/ui/test/session-fixture';
import { EMPTY_PARAMS } from '../access/slots';
import { Hosts } from './hosts';
import {
  HOSTILE_FINDING,
  LAB_TRUST,
  fakePopup,
  freezeDate,
  mockGroups,
  mockHosts,
  renderSSH,
  serveSSH,
  writes,
} from './test-helpers';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/access',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => {
  freezeDate();
  stubWide(true);
});
afterEach(() => {
  cancelFreshAuth();
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const row = (id: string) => document.querySelector<HTMLElement>(`[data-ssh-host="${id}"]`)!;
const cells = (id: string) => Array.from(row(id).querySelectorAll('td')).map((td) => td.textContent!.trim());
const detail = (id: string) => document.querySelector<HTMLElement>(`[data-ssh-detail="${id}"]`);

async function mount() {
  const go = vi.fn();
  const r = renderSSH(<Hosts params={EMPTY_PARAMS} go={go} />);
  await waitFor(() => expect(document.querySelectorAll('[data-ssh-host]')).toHaveLength(6));
  return { ...r, go };
}

describe('<Hosts>', () => {
  it('rows, words and detail rows', async () => {
    serveSSH();
    const { container } = await mount();
    expect(Array.from(document.querySelectorAll('[data-ssh-host]')).map((r) => r.getAttribute('data-ssh-host'))).toEqual([
      'web-1',
      'web-2',
      'db-1',
      'build-1',
      'nas',
      'old-pi',
    ]);
    expect(row('web-1').tagName).toBe('TR');
    const heads = Array.from(document.querySelectorAll('thead th')).map((th) => th.textContent!.trim());
    expect(heads).toEqual([
      'Host',
      'Host groups',
      'State',
      'Last sync',
      'Bundle applied / current',
      'Host certificate until',
      'Actions',
    ]);

    expect(cells('web-1').slice(0, 6)).toEqual(['web-1web-1.example.org', 'web', 'ok', '22 Dec, 11:38', '14 / 14', '29 Dec 2026']);
    expect(cells('web-2').slice(0, 6)).toEqual([
      'web-2web-2.example.org',
      'web',
      'stale2 findings',
      '22 Dec, 08:29',
      '12 / 14 behind',
      '29 Dec 2026',
    ]);
    expect(cells('build-1').slice(0, 6)).toEqual(['build-1build-1.lan', 'lab', 'not enrolled', '—', '0 / 14 behind', '—']);
    expect(cells('nas').slice(0, 6)).toEqual(['nasnas.lan, 192.0.2.20', 'lab', 'unmanaged', '—', '—', '30 Dec 2026']);
    expect(cells('old-pi').slice(0, 6)).toEqual(['old-piold-pi.lan', 'lab', 'removal pending', '19 Dec, 22:10', '11 / 14 behind', '—']);
    // The id is <Mono> with its full value in a title.
    const id = row('web-2').querySelector('code')!;
    expect(id.textContent).toBe('web-2');
    expect(id.getAttribute('title')).toBe('web-2');
    // Each row has Who can reach… and the ⋯ menu.
    expect(within(row('web-1')).getByRole('button', { name: 'Who can reach web-1…' })).toBeTruthy();
    expect(within(row('web-1')).getByRole('button', { name: 'More actions for web-1' })).toBeTruthy();

    // Detail rows: findings, notes or unmanaged only.
    expect(detail('web-1')).toBeNull();
    expect(detail('db-1')).toBeNull();
    const d2 = detail('web-2')!;
    expect(d2.tagName).toBe('TR');
    expect(row('web-2').nextElementSibling).toBe(d2);
    // Drawn directly in the row: no disclosure to open.
    expect(d2.querySelector('details, summary')).toBeNull();
    expect(d2.textContent).not.toContain('About web-2');
    expect(d2.textContent).toContain(
      'No sync for 3 h 12 min: the host’s timer may be stopped (systemctl status portcullis-host.timer).'
    );
    expect(d2.textContent).toContain('Bundle 12 of 14 applied: anna’s new grant isn’t on this host yet.');
    expect(d2.textContent).toContain('sshd_config: ' + HOSTILE_FINDING);
    expect(d2.textContent).toContain('deploy: has a password');
    // Server text is text (Review Focus 4).
    expect(d2.querySelector('img')).toBeNull();
    expect(document.querySelector('img')).toBeNull();
    // build-1 and old-pi carry no notes in this fixture: no detail row.
    expect(detail('build-1')).toBeNull();
    expect(detail('nas')).not.toBeNull();

    expect(document.querySelector('[data-ssh-hosts-footer]')!.textContent).toBe(
      'Managed hosts sync every 5 min. Unmanaged hosts trust the CA with portcullis host trust and never report back.'
    );
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('unmanaged trust command with Copy', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    serveSSH();
    const { container } = await mount();
    const d = detail('nas')!;
    expect(d.textContent).toContain('Unmanaged: it trusts the CA through host group lab. Run once on the host:');
    const trust = d.querySelectorAll('[data-ssh-trust]');
    expect(trust).toHaveLength(1);
    expect(trust[0]!.getAttribute('data-ssh-trust')).toBe('lab');
    expect(trust[0]!.tagName).toBe('CODE');
    expect(trust[0]!.textContent).toBe(LAB_TRUST);
    // Only the unmanaged host shows a trust command.
    expect(document.querySelectorAll('[data-ssh-trust]')).toHaveLength(1);
    await userEvent.click(within(d).getByRole('button', { name: 'Copy the trust command for lab' }));
    expect(writeText).toHaveBeenCalledWith(LAB_TRUST);
    await waitFor(() => expect(within(d).getByRole('status').textContent).toBe('Copied.'));
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('phone cards and the menu as a bottom sheet', async () => {
    stubWide(false);
    serveSSH();
    const { baseElement, go } = await mount();
    expect(document.querySelector('table')).toBeNull();
    const card = row('web-2');
    expect(card.textContent).toContain('web-2 · stale');
    expect(card.textContent).toContain('web-2.example.org · web');
    expect(card.textContent).toContain('synced 22 Dec, 08:29 · bundle 12 / 14 · host cert until 29 Dec 2026');
    expect(card.textContent).toContain('Bundle 12 of 14 applied');
    expect(row('build-1').textContent).toContain('never synced · bundle 0 / 14');
    expect(row('build-1').textContent).not.toContain('host cert until');
    expect(row('nas').textContent).toContain('nas.lan, 192.0.2.20 · lab');
    expect(row('nas').textContent).toContain('never reports back · host cert until 30 Dec 2026');
    expect(row('nas').querySelector('[data-ssh-trust="lab"]')!.textContent).toBe(LAB_TRUST);
    expect(row('old-pi').textContent).toContain('synced 19 Dec, 22:10 · bundle 11 / 14');
    expect(within(card).getByRole('button', { name: 'Who can reach web-2…' })).toBeTruthy();

    await userEvent.click(within(card).getByRole('button', { name: 'More actions for web-2' }));
    const sheet = await screen.findByRole('dialog', { name: 'web-2' });
    expect(sheet.textContent).toContain('managed · web');
    const items = within(sheet)
      .getAllByRole('button')
      .concat(within(sheet).getAllByRole('link'))
      .filter((b) => b.textContent !== 'Close');
    expect(items.map((b) => b.textContent!.trim()).sort()).toEqual(
      ['Certificates for this host\'s groups', 'New enrolment code…', 'Remove an account…', 'Remove host…'].sort()
    );
    // 44 px rows.
    for (const b of items) expect(b.className).toContain('min-h-[var(--pc-touch)]');
    const certs = within(sheet).getByRole('link', { name: "Certificates for this host's groups" });
    expect(linkHref(certs)).toBe('/access/?section=ssh&sub=certs&host_groups=web');
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);
    await userEvent.click(certs);
    expect(go).toHaveBeenCalledWith({ section: 'ssh', sub: 'certs', params: { host_groups: 'web' } });
  });

  it('phone sheet: New enrolment code… opens the popup inside the click', async () => {
    stubWide(false);
    const { open } = fakePopup();
    const sent = serveSSH();
    await mount();
    await userEvent.click(within(row('web-2')).getByRole('button', { name: 'More actions for web-2' }));
    const sheet = await screen.findByRole('dialog', { name: 'web-2' });
    const item = within(sheet).getByRole('button', { name: 'New enrolment code…' });
    expect(item.querySelector('svg.lucide-lock[aria-hidden="true"]')).not.toBeNull();
    fireEvent.click(item);
    // Read synchronously, right after the click handler returned.
    expect(open).toHaveBeenCalledTimes(1);
    expect(writes(sent)).toEqual([]);
  });

  it('no empty detail row: an unmanaged host whose groups have no trust command', async () => {
    const nas = mockHosts().find((h) => h.id === 'nas')!;
    const sent = serveSSH({
      'GET /api/ssh/hosts': () => json({ hosts: [nas] }),
      'GET /api/ssh/hostgroups': () =>
        json({ host_groups: mockGroups().map((g) => (g.id === 'lab' ? { ...g, trust_command: '' } : g)) }),
    });
    renderSSH(<Hosts params={EMPTY_PARAMS} go={() => {}} />);
    await waitFor(() => expect(row('nas')).not.toBeNull());
    // Once the host groups have been read too.
    await waitFor(() => expect(sent.some((s) => s.path === '/api/ssh/hostgroups')).toBe(true));
    await new Promise((r) => setTimeout(r, 50));
    expect(detail('nas')).toBeNull();
    expect(row('nas').textContent).not.toContain('Unmanaged:');
  });

  it('a removed host has only Remove host…', async () => {
    serveSSH();
    await mount();
    await userEvent.click(within(row('old-pi')).getByRole('button', { name: 'More actions for old-pi' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Remove host…']);
  });

  it('no hosts yet', async () => {
    serveSSH({ 'GET /api/ssh/hosts': () => json({ hosts: [] }) });
    const { container } = renderSSH(<Hosts params={EMPTY_PARAMS} go={() => {}} />);
    const empty = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('[data-ssh-hosts-empty]');
      if (!el) throw new Error('no empty state');
      return el;
    });
    expect(within(empty).getByRole('heading', { name: 'No hosts yet' })).toBeTruthy();
    expect(empty.textContent).toContain(
      'Add a host to give people short-lived SSH certificates for it. Create a host group first if you need one other than the built-in all.'
    );
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('a failed read shows Try again', async () => {
    let n = 0;
    serveSSH({ 'GET /api/ssh/hosts': () => (n++ === 0 ? json({ error: 'ssh: store down' }, 500) : json({ hosts: [] })) });
    renderSSH(<Hosts params={EMPTY_PARAMS} go={() => {}} />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain("The hosts couldn't be loaded: 500 ssh: store down.");
    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(document.querySelector('[data-ssh-hosts-empty]')).not.toBeNull());
  });
});
