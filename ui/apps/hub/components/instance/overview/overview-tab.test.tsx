import { describe, it, expect, vi, afterEach } from 'vitest';
import { screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { ContainerStatus, OpRecord } from '@portcullis/api';
import { renderPage, servePage } from '../../../test/instance-render';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { OverviewTab } from './overview-tab';
import { FAMILY, pageInstances, pageCatalogList } from '../../../test/fixtures/instance';
import { AXE_RULES } from '../../../test/test-render';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/apps/instance',
  useRouter: () => ({ push: vi.fn(), replace: () => {} }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const q = (sel: string) => document.querySelector<HTMLElement>(sel);
const find = (sel: string) =>
  waitFor(() => {
    const el = q(sel);
    if (!el) throw new Error('no ' + sel);
    return el;
  });

const familyStatus: ContainerStatus[] = [
  { name: 'pc-nextcloud-family-app-1', service: 'app', state: 'running', status: 'running (healthy)' },
  { name: 'pc-nextcloud-family-db-1', service: 'db', state: 'running', status: 'running (healthy)' },
  { name: 'pc-nextcloud-family-redis-1', service: 'redis', state: 'running', status: 'running' },
  { name: 'pc-nextcloud-family-office-1', service: 'office', state: 'restarting', status: 'restarting (3 times)' },
  { name: 'pc-nextcloud-family-setup-1', service: 'setup', state: 'exited', status: 'exited (0)', job: true, job_state: 'done' },
];

const familyLastOp: OpRecord = {
  op: 'enable',
  op_id: 'op-enable-1',
  at: '2026-12-22T07:41:00Z',
  ok: true,
  running: false,
  stoppable: false,
  steps: [{ key: 'start', label: 'Start the containers', state: 'done' }],
};

const familyBackups = [
  {
    archive: 'nextcloud-family/2026-12-22T0300.tar.zst',
    reason: 'nightly',
    at: '2026-12-22T03:00:00Z',
    size_bytes: 2400000000,
  },
];

describe('<OverviewTab>', () => {
  it('label saves and says what people now see', async () => {
    servePage({
      routes: {
        'GET /api/templates/status/nextcloud-family': () => json(familyStatus),
        'PUT /api/instances/nextcloud-family/label': () => json({ ...pageInstances[0], label: 'Work' }),
        'GET /api/instances/nextcloud-family/backups': () => json(familyBackups),
      },
      lastop: { [FAMILY]: familyLastOp },
    });
    const inst = pageInstances.find((i) => i.id === FAMILY)!;
    renderPage(<OverviewTab inst={inst} />);

    await find('[data-pg-label]');
    const inp = q('[data-pg-label]') as HTMLInputElement;
    const saveBtn = q('[data-pg-label-save]') as HTMLButtonElement;
    expect(inp.value).toBe('Family');

    await userEvent.clear(inp);
    await userEvent.type(inp, 'Work');
    await userEvent.click(saveBtn);

    const result = await find('[data-pg-label-result]');
    expect(result).toHaveTextContent('Saved: people now see "Nextcloud · Work".');
  });

  it('label refusal shows under the field', async () => {
    servePage({
      routes: {
        'GET /api/templates/status/nextcloud-family': () => json(familyStatus),
        'PUT /api/instances/nextcloud-family/label': () => json({ error: 'Label is too long' }, 400),
        'GET /api/instances/nextcloud-family/backups': () => json(familyBackups),
      },
      lastop: { [FAMILY]: familyLastOp },
    });
    const inst = pageInstances.find((i) => i.id === FAMILY)!;
    renderPage(<OverviewTab inst={inst} />);

    await find('[data-pg-label]');
    const inp = q('[data-pg-label]') as HTMLInputElement;
    const saveBtn = q('[data-pg-label-save]') as HTMLButtonElement;

    await userEvent.clear(inp);
    await userEvent.type(inp, 'X'.repeat(100));
    await userEvent.click(saveBtn);

    const result = await find('[data-pg-label-result]');
    expect(result).toHaveTextContent('Label is too long');
    expect(result).toHaveAttribute('role', 'alert');
  });

  it('facts list', async () => {
    servePage({
      routes: {
        'GET /api/templates/status/nextcloud-family': () => json(familyStatus),
        'GET /api/instances/nextcloud-family/backups': () => json(familyBackups),
      },
      lastop: { [FAMILY]: familyLastOp },
    });
    const inst = pageInstances.find((i) => i.id === FAMILY)!;
    renderPage(<OverviewTab inst={inst} />);

    await find('[data-pg-label]');
    expect(screen.getByText('App')).toBeTruthy();
    await screen.findByText('Nextcloud');
    expect(screen.getByText('Instance id')).toBeTruthy();
    expect(screen.getByText(FAMILY)).toBeTruthy();
    expect(screen.getByText('Compose project')).toBeTruthy();
    expect(q('[data-compose-project]')).toHaveTextContent('pc-' + FAMILY);
    expect(screen.getByText('Runs on')).toBeTruthy();
    expect(q('[data-runs-on]')).toHaveTextContent('primary');
    expect(screen.getByText('Users group')).toBeTruthy();
    expect(screen.getByText('Admins group')).toBeTruthy();
    // Keycloak clients and Setup choices only shown if applicable (this fixture has neither)
  });

  it('who is in it links to the Groups tab', async () => {
    servePage({
      routes: {
        'GET /api/templates/status/nextcloud-family': () => json(familyStatus),
        'GET /api/instances/nextcloud-family/backups': () => json(familyBackups),
      },
      lastop: { [FAMILY]: familyLastOp },
    });
    const inst = pageInstances.find((i) => i.id === FAMILY)!;
    renderPage(<OverviewTab inst={inst} />);

    const link = await screen.findByRole('button', { name: /who is in it/ });
    expect(link).toHaveAttribute('data-page-tab-go', 'groups');
  });

  it('containers: 4 of 5 running, restarting (3 times), refresh', async () => {
    servePage({
      routes: {
        'GET /api/templates/status/nextcloud-family': () => json(familyStatus),
        'GET /api/instances/nextcloud-family/backups': () => json(familyBackups),
      },
      lastop: { [FAMILY]: familyLastOp },
    });
    const inst = pageInstances.find((i) => i.id === FAMILY)!;
    renderPage(<OverviewTab inst={inst} />);

    await find('[data-pg-containers]');
    await screen.findByText('4 of 5 running');
    expect(screen.getByText('pc-nextcloud-family-office-1')).toBeTruthy();
    expect(screen.getByText(/office · restarting \(3 times\)/)).toBeTruthy();
    expect(screen.getByText(/setup · setup job done/)).toBeTruthy();
    expect(q('[data-pg-containers-reload]')).toBeTruthy();
  });

  it('last op and newest backup lines; show steps opens the sheet', async () => {
    servePage({
      routes: {
        'GET /api/templates/status/nextcloud-family': () => json(familyStatus),
        'GET /api/instances/nextcloud-family/backups': () => json(familyBackups),
      },
      lastop: { [FAMILY]: familyLastOp },
    });
    const inst = pageInstances.find((i) => i.id === FAMILY)!;
    const opProgress = { open: vi.fn() };
    renderPage(<OverviewTab inst={inst} />, { opProgress });

    await find('#inst-lastop');
    // Wait for the lastOp and backups data to load
    await screen.findByText('enable');
    expect(screen.getByText(/22 Dec 2026/)).toBeTruthy();
    expect(screen.getByText(/Newest backup:/)).toBeTruthy();
    expect(screen.getByText(/nextcloud-family\/2026-12-22T0300.tar.zst/)).toBeTruthy();
    expect(screen.getByText(/nightly/)).toBeTruthy();
    expect(screen.getByText(/2.2 GB/)).toBeTruthy();

    const showBtn = screen.getByRole('button', { name: /show steps/ });
    await userEvent.click(showBtn);
    await waitFor(() => expect(opProgress.open).toHaveBeenCalledWith(FAMILY, 'op-enable-1'));
  });

  it('sign-in notes are sanitised', async () => {
    // Create a custom catalog with notes_html containing dangerous HTML
    const customCatalog = pageCatalogList.map((t) => {
      if (t.id === 'nextcloud') {
        return {
          ...t,
          manifest: {
            ...t.manifest,
            auth: {
              ...t.manifest.auth,
              notes_html: '<p>x<img onerror="alert(1)"></p>',
            },
          },
        };
      }
      return t;
    });

    servePage({
      routes: {
        'GET /api/templates': () => json(customCatalog),
        'GET /api/templates/status/nextcloud-family': () => json(familyStatus),
        'GET /api/instances/nextcloud-family/backups': () => json(familyBackups),
      },
      lastop: { [FAMILY]: familyLastOp },
    });
    const inst = pageInstances.find((i) => i.id === FAMILY)!;
    const { container } = renderPage(<OverviewTab inst={inst} />);

    await find('[data-pg-label]');
    // Wait for catalog to load and sign-in notes to render
    await screen.findByText('Sign-in notes');
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText('x')).toBeTruthy();
  });

  it('danger zone opens the delete launcher', async () => {
    servePage({
      routes: {
        'GET /api/templates/status/nextcloud-family': () => json(familyStatus),
        'GET /api/instances/nextcloud-family/backups': () => json(familyBackups),
      },
      lastop: { [FAMILY]: familyLastOp },
    });
    const inst = pageInstances.find((i) => i.id === FAMILY)!;
    const del = { open: vi.fn() };
    renderPage(<OverviewTab inst={inst} />, { del });

    const deleteBtn = await screen.findByRole('button', { name: /Delete instance…/ });
    expect(deleteBtn).toHaveAttribute('data-page-tab-go', 'delete');
    await userEvent.click(deleteBtn);
    await waitFor(() => expect(del.open).toHaveBeenCalledWith(FAMILY));
  });

  it('phone: containers first', async () => {
    servePage({
      routes: {
        'GET /api/templates/status/nextcloud-family': () => json(familyStatus),
        'GET /api/instances/nextcloud-family/backups': () => json(familyBackups),
      },
      lastop: { [FAMILY]: familyLastOp },
    });
    const inst = pageInstances.find((i) => i.id === FAMILY)!;

    const { container } = renderPage(<OverviewTab inst={inst} />);
    await find('[data-pg-containers]');

    // Check visual order: containers card's parent has order-1 on phone, instance has order-2
    const containerCard = container.querySelector('[data-overview-card="containers"]');
    const instanceCard = container.querySelector('[data-overview-card="instance"]');
    expect(containerCard).toBeTruthy();
    expect(instanceCard).toBeTruthy();

    // The containers card's parent has order-1, instance's parent has order-2
    const containerParent = containerCard!.parentElement;
    const instanceParent = instanceCard!.parentElement;
    expect(containerParent).toHaveClass('order-1');
    expect(instanceParent).toHaveClass('order-2');
  });

  it('vitest-axe passes', async () => {
    servePage({
      routes: {
        'GET /api/templates/status/nextcloud-family': () => json(familyStatus),
        'GET /api/instances/nextcloud-family/backups': () => json(familyBackups),
      },
      lastop: { [FAMILY]: familyLastOp },
    });
    const inst = pageInstances.find((i) => i.id === FAMILY)!;
    const { container } = renderPage(<OverviewTab inst={inst} />);
    await find('[data-pg-label]');
    expect((await axe(container, { rules: AXE_RULES.rules })).violations).toEqual([]);
  });
});
