/**
 * Plan 7f Task 4: <ServersCard> (was web/servers.js listHtml): the rows,
 * their words and actions (TestServersPanel), the problem line from the
 * code with hostile text kept literal (Review Focus 3), the Kubernetes
 * nodes, the phone cards, the load error and Stop enrolment.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { ServersPage } from '@portcullis/api';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { useServers } from '../../../lib/hub-settings/servers/queries';
import { ServersCard, SERVERS_FOOT, type ServerActions } from './servers-card';
import { mockNodes, mockServers, page, renderServers, server, serveServers, writes } from './test-helpers';

beforeEach(() => {
  stubWide(true);
  // Now is the fixtures' day: short dates drop the year only in now's year,
  // so the real clock (2027 already in some zone) must not decide.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-22T12:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** The card fed by the real servers read, as the section feeds it. */
function Live(props: ServerActions & { kube?: boolean }) {
  const q = useServers();
  return <ServersCard page={q.data} error={q.error} onRetry={() => void q.refetch()} {...props} />;
}

const row = (id: string) => document.querySelector<HTMLElement>(`[data-server="${id}"]`)!;
const acts = (el: Element) => [...el.querySelectorAll('[data-srv-act]')].map((b) => b.getAttribute('data-srv-act'));

/** Open a row's ⋯ and return its menu items' data-srv-act. */
async function menuActs(id: string): Promise<string[]> {
  await userEvent.click(screen.getByRole('button', { name: `More actions for ${id}` }));
  const items = await screen.findAllByRole('menuitem');
  const out = items.map((i) => i.getAttribute('data-srv-act')!);
  await userEvent.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  return out;
}

describe('<ServersCard>', () => {
  it('rows, words and actions', async () => {
    // TestServersPanel's page: the primary and an enrolling "NAS <b>".
    const panel = page([
      server('primary', 'Primary', { instances: ['a'] }),
      server('nas', 'NAS <b>', {
        state: 'enrolling',
        runtime: 'docker',
        arch: 'arm64',
        cpus: 4,
        mem_bytes: 8e9,
        disk_total: 1e12,
        disk_free: 5e11,
      }),
    ]);
    serveServers({}, { page: panel });
    const onAdd = vi.fn();
    const onSettings = vi.fn();
    const onRevoke = vi.fn();
    const onRemove = vi.fn();
    const { container } = renderServers(
      <main>
        <Live onAdd={onAdd} onSettings={onSettings} onRevoke={onRevoke} onRemove={onRemove} />
      </main>
    );
    await screen.findByText('NAS <b>');
    const card = container.querySelector('section#servers[data-servers]')!;
    expect(card).not.toBeNull();
    expect(within(card as HTMLElement).getByRole('heading', { name: /^Servers/ })).toBeTruthy();
    expect(card.textContent).toContain('The primary and the worker servers your apps can run on.');
    expect([...container.querySelectorAll('[data-server]')].map((r) => r.getAttribute('data-server'))).toEqual(['primary', 'nas']);
    // The name is text, never markup.
    expect(row('nas').querySelector('b b, strong b')).toBeNull();
    expect(row('nas').textContent).toContain('NAS <b>');
    expect(row('nas').textContent).toContain('500.0 GB of 1.0 TB');
    expect(row('nas').textContent).toContain('docker · arm64');
    expect(row('nas').textContent).toContain('waiting for the join');
    expect(row('primary').textContent).toContain('this server');
    // The detail anchors (hidden).
    for (const id of ['primary', 'nas']) {
      const a = container.querySelector<HTMLElement>(`[data-server-detail="${id}"]`)!;
      expect(a.hidden).toBe(true);
    }
    // Actions: Settings… on every row, then Stop enrolment while enrolling (R15); ⋯ only on workers.
    expect(acts(row('primary'))).toEqual(['details']);
    expect(acts(row('nas'))).toEqual(['details', 'stop-enrol']);
    await userEvent.click(row('nas').querySelector<HTMLButtonElement>('[data-srv-act="details"]')!);
    expect(onSettings).toHaveBeenCalledWith('nas');
    onSettings.mockClear();
    expect(screen.queryByRole('button', { name: 'More actions for primary' })).toBeNull();
    expect(await menuActs('nas')).toEqual(['revoke', 'remove']);
    // Add a server… in the title, with the lock icon.
    const add = container.querySelector<HTMLButtonElement>('button[data-srv-act="add"]')!;
    expect(add.textContent).toBe('Add a server…');
    expect(add.querySelector('svg.lucide-lock')).not.toBeNull();
    expect(card.textContent).toContain(SERVERS_FOOT);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    await userEvent.click(add);
    expect(onAdd).toHaveBeenCalledTimes(1);
    await userEvent.click(row('primary').querySelector<HTMLButtonElement>('[data-srv-act="details"]')!);
    expect(onSettings).toHaveBeenCalledWith('primary');
    await userEvent.click(screen.getByRole('button', { name: 'More actions for nas' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: /Revoke… \(lost or stolen\)/ }));
    expect(onRevoke).toHaveBeenCalledWith(expect.objectContaining({ id: 'nas' }));
    await userEvent.click(screen.getByRole('button', { name: 'More actions for nas' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: /Remove…/ }));
    expect(onRemove).toHaveBeenCalledWith(expect.objectContaining({ id: 'nas' }));
    cleanup();

    // The mockup's four: columns, the Hub's times, schedules, the offline problem; revoked rows have no Revoke.
    const four = mockServers();
    four.push(server('old', 'Old box', { state: 'revoked' }));
    serveServers({}, { page: page(four) });
    renderServers(<Live />);
    await screen.findByText('Garage NAS');
    const heads = [...document.querySelectorAll('thead th')].map((th) => th.textContent);
    expect(heads).toEqual(['Server', 'State', 'CPUs · memory · free space', '#Instances', 'Last contact', 'Scheduled backups', 'Actions']);
    const nas = row('nas-garage');
    expect(nas.textContent).toContain('podman (rootless) · amd64');
    expect(nas.textContent).toContain('4 · 16.0 GB');
    expect(nas.textContent).toContain('disk 410.0 GB of 500.0 GB free');
    expect(nas.textContent).toContain('data 6.2 TB of 8.0 TB free');
    expect(nas.textContent).toContain('22 Dec, 12:03');
    expect(nas.textContent).toContain('agent 0.9.4 · cert until 30 Jan 2027');
    expect(nas.textContent).toContain('weekly on Sunday at 04:00');
    expect(within(nas).getByText('ready').className).toMatch(/success/);
    expect(row('primary').textContent).toContain('daily at 03:00');
    expect(within(row('attic-pi')).getByText('offline')).toBeTruthy();
    expect(row('attic-pi').querySelector('[data-srv-problem]')!.textContent).toMatch(
      /^No contact for \d+ (hours|days): the agent may be stopped \(systemctl status portcullis-agent\)\.$/
    );
    expect(row('lab').textContent).toContain('—');
    expect(acts(row('old'))).toEqual(['details']);
    expect(await menuActs('old')).toEqual(['remove']);
    expect(await menuActs('attic-pi')).toEqual(['revoke', 'remove']);
  });

  it('problem line from the code; hostile text literal', async () => {
    const long = 'x'.repeat(300);
    const id64 = 'a'.repeat(64);
    const hostile = page([
      server('primary', 'This server'),
      server(id64, 'NAS <b>', {
        agent_version: '0.9<script>',
        last_contact: '2026-12-22T11:03:00Z',
        problem: { code: 'agent_error', since: '2026-12-22T11:00:00Z' },
        error: long,
      }),
      // An unknown code: "Problem since <time>." and the error text, nothing more.
      server('odd', 'Odd', { problem: { code: 'mystery' as never, since: '2026-12-22T11:00:00Z' }, error: '<img src=x onerror=alert(1)>' }),
      // A zero since: no date.
      server('zero', 'Zero', { problem: { code: 'mystery' as never, since: '0001-01-01T00:00:00Z' } }),
      // R14: no problem but an error (enrolling): a muted note, no alert icon.
      server('enr', 'Enrolling', { state: 'enrolling', error: 'the join code expired <i>x</i>' }),
    ]);
    serveServers({}, { page: hostile });
    const { container } = renderServers(<Live />);
    await screen.findByText('NAS <b>');
    expect(container.querySelector('script, img, i, b b')).toBeNull();
    const h = row(id64);
    expect(h.textContent).toContain('agent 0.9<script>');
    const p = h.querySelector<HTMLElement>('[data-srv-problem]')!;
    expect(p.textContent).toBe('The agent reports a problem: ' + long);
    expect(p.querySelector('svg')).not.toBeNull();
    expect(p.className).toContain('[overflow-wrap:anywhere]');
    expect(row('odd').querySelector('[data-srv-problem]')!.textContent).toBe('Problem since 22 Dec, 12:00. <img src=x onerror=alert(1)>');
    expect(row('zero').querySelector('[data-srv-problem]')!.textContent).toBe('Problem.');
    const note = row('enr').querySelector<HTMLElement>('[data-srv-note]')!;
    expect(note.textContent).toBe('the join code expired <i>x</i>');
    expect(note.querySelector('svg')).toBeNull();
    expect(row('enr').querySelector('[data-srv-problem]')).toBeNull();
    // No problem and no error: no line.
    expect(row('primary').querySelector('[data-srv-problem], [data-srv-note]')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // The 390 px phone: the same text, in cards that wrap instead of scrolling sideways.
    stubWide(false);
    serveServers({}, { page: hostile });
    const phone = renderServers(<Live />);
    await screen.findByText('NAS <b>');
    expect(phone.container.querySelector('table')).toBeNull();
    const c = row(id64);
    expect(c.querySelector('[data-srv-problem]')!.textContent).toBe('The agent reports a problem: ' + long);
    const card = c.querySelector<HTMLElement>('[data-srv-card]')!;
    expect(card.className).toContain('min-w-0');
    for (const l of card.querySelectorAll<HTMLElement>('[data-srv-line]')) expect(l.className).toContain('[overflow-wrap:anywhere]');
    expect(c.textContent).toContain(id64);
    expect(phone.container.querySelector('script, img, i')).toBeNull();
    expect((await axe(phone.container, AXE_RULES)).violations).toEqual([]);
  });

  it('kubernetes: nodes, role · class · site, no worker command', async () => {
    serveServers({}, { runtime: 'kubernetes' });
    const { container } = renderServers(
      <main>
        <Live kube />
      </main>
    );
    await screen.findByText('NUC 1');
    const card = container.querySelector<HTMLElement>('section#servers[data-servers]')!;
    expect(within(card).getByRole('heading', { name: /^Cluster nodes/ })).toBeTruthy();
    expect(card.textContent).toContain(
      'Kubernetes: every machine is a cluster node. Adding, revoking and removing a node need a fresh sign-in.'
    );
    expect(container.querySelector('button[data-srv-act="add"]')!.textContent).toBe('Add a cluster node…');
    const heads = [...document.querySelectorAll('thead th')].map((th) => th.textContent);
    expect(heads).toEqual(['Node', 'State', 'Role · class · site', 'CPUs · memory', '#Instances', 'Actions']);
    expect(row('n1').textContent).toContain('server · home · main · ingress · storage');
    expect(row('n3').textContent).toContain('server · cloud · fsn · ingress');
    expect(row('n1').textContent).toContain('8 · 32.0 GB');
    expect(row('n1').textContent).toContain('14');
    expect(acts(row('n1'))).toEqual(['details']);
    expect(acts(row('n4'))).toEqual(['details', 'stop-enrol']);
    expect(await menuActs('n3')).toEqual(['revoke', 'remove']);
    expect(card.textContent).not.toContain('worker join');
    expect(card.textContent).not.toContain(SERVERS_FOOT);
    expect(card.textContent).not.toContain('Scheduled backups');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('phone cards keep every action', async () => {
    stubWide(false);
    serveServers();
    const onSettings = vi.fn();
    const { container } = renderServers(<Live onSettings={onSettings} />);
    await screen.findByText('Garage NAS');
    expect(container.querySelector('table')).toBeNull();
    const nas = row('nas-garage');
    const line = (el: HTMLElement) => [...el.querySelectorAll('[data-srv-line]')].map((l) => l.textContent);
    expect(line(nas)).toEqual([
      'Garage NAS nas-garage · ready',
      'podman (rootless) · amd64',
      '4 · 16.0 GB · disk 410.0 GB of 500.0 GB free · data 6.2 TB of 8.0 TB free',
      '5 instances · backups weekly on Sunday at 04:00 · last contact 22 Dec, 12:03',
    ]);
    expect(line(row('attic-pi')).at(-1)).toMatch(/^No contact for/);
    expect(acts(nas)).toEqual(['details']);
    expect(acts(row('primary'))).toEqual(['details']);
    expect(acts(row('lab'))).toEqual(['details', 'stop-enrol']);
    expect(row('primary').querySelector('[aria-label^="More actions"]')).toBeNull();
    for (const id of ['nas-garage', 'attic-pi', 'lab']) {
      const more = within(row(id)).getByRole('button', { name: `More actions for ${id}` });
      expect(more.getAttribute('style')).toContain('min-width: var(--pc-touch)');
    }
    await userEvent.click(nas.querySelector<HTMLButtonElement>('[data-srv-act="details"]')!);
    expect(onSettings).toHaveBeenCalledWith('nas-garage');
    // The ⋯ is a bottom sheet with 44 px rows.
    await userEvent.click(within(nas).getByRole('button', { name: 'More actions for nas-garage' }));
    const sheet = await screen.findByRole('dialog', { name: 'Garage NAS' });
    const items = [...sheet.querySelectorAll<HTMLElement>('[data-srv-act]')];
    expect(items.map((b) => b.getAttribute('data-srv-act'))).toEqual(['revoke', 'remove']);
    for (const b of items) expect(b.className).toContain('min-h-[var(--pc-touch)]');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('a load error: the words and Try again', async () => {
    let fail = true;
    serveServers({
      'GET /api/servers': () =>
        fail ? new Response('agent store locked\n', { status: 503, headers: { 'Content-Type': 'text/plain' } }) : json(page(mockServers())),
    });
    const { container } = renderServers(<Live />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain("The servers couldn't be loaded: 503 agent store locked.");
    expect(container.querySelector('[data-server]')).toBeNull();
    expect(container.querySelector('button[data-srv-act="add"]')).toBeNull();
    fail = false;
    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    await screen.findByText('Garage NAS');
  });

  it('stop enrolment posts, refetches and shows a refusal under the row', async () => {
    let reads = 0;
    let answer: () => Response = () => json({ status: 'stopping', server: 'lab' });
    const sent = serveServers({
      'GET /api/servers': () => {
        reads++;
        return json(page(mockServers()));
      },
      'POST /api/servers/lab/op/stop': () => answer(),
    });
    renderServers(<Live />);
    await screen.findByText('Lab box');
    const before = reads;
    await userEvent.click(row('lab').querySelector<HTMLButtonElement>('[data-srv-act="stop-enrol"]')!);
    await waitFor(() => expect(writes(sent)).toEqual([{ method: 'POST', path: '/api/servers/lab/op/stop', body: {} }]));
    await waitFor(() => expect(reads).toBeGreaterThan(before));
    expect(row('lab').querySelector('[data-srv-refusal]')).toBeNull();

    answer = () => new Response('the enrolment already ended\n', { status: 409, headers: { 'Content-Type': 'text/plain' } });
    await userEvent.click(row('lab').querySelector<HTMLButtonElement>('[data-srv-act="stop-enrol"]')!);
    await waitFor(() => expect(row('lab').querySelector('[data-srv-refusal]')!.textContent).toBe('the enrolment already ended'));
    expect(row('lab').querySelector('[data-srv-refusal]')!.getAttribute('role')).toBe('alert');
  });

  it('impersonation: Add, Stop enrolment, Revoke and Remove are off; Settings… opens', async () => {
    const sent = serveServers({}, { impersonating: true });
    const onSettings = vi.fn();
    const onAdd = vi.fn();
    const onRevoke = vi.fn();
    const onRemove = vi.fn();
    renderServers(<Live onSettings={onSettings} onAdd={onAdd} onRevoke={onRevoke} onRemove={onRemove} />);
    await screen.findByText('Lab box');
    const add = document.querySelector<HTMLButtonElement>('button[data-srv-act="add"]')!;
    const stop = row('lab').querySelector<HTMLButtonElement>('[data-srv-act="stop-enrol"]')!;
    for (const b of [add, stop]) {
      await waitFor(() => expect(b).toBeDisabled());
      expect(b.closest('[data-write-blocked]')!.textContent).toContain(READ_ONLY_REASON);
      await userEvent.click(b);
    }
    expect(onAdd).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'More actions for nas-garage' }));
    for (const hook of ['revoke', 'remove']) {
      const item = document.querySelector(`[role="menuitem"][data-srv-act="${hook}"]`)!;
      expect(item).toHaveAttribute('aria-disabled', 'true');
      expect(item.textContent).toContain(READ_ONLY_REASON);
      await userEvent.click(item);
    }
    expect(onRevoke).not.toHaveBeenCalled();
    expect(onRemove).not.toHaveBeenCalled();
    await userEvent.keyboard('{Escape}');
    await userEvent.click(row('nas-garage').querySelector<HTMLButtonElement>('[data-srv-act="details"]')!);
    expect(onSettings).toHaveBeenCalledWith('nas-garage');
    expect(writes(sent)).toEqual([]);
  });

  it('nodes on a phone: the same actions', async () => {
    stubWide(false);
    serveServers({}, { page: page(mockNodes(), { add_kind: 'cluster-node' } as Partial<ServersPage>) });
    renderServers(<Live kube />);
    await screen.findByText('NUC 1');
    const line = [...row('n1').querySelectorAll('[data-srv-line]')].map((l) => l.textContent);
    expect(line).toEqual(['NUC 1 n1 · ready', 'server · home · main · ingress · storage', '8 · 32.0 GB · 14 instances']);
    expect(acts(row('n4'))).toEqual(['details', 'stop-enrol']);
    expect(within(row('n4')).getByRole('button', { name: 'More actions for n4' })).toBeTruthy();
  });
});
