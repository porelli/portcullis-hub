import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { UpdatesList } from '@portcullis/api';
import { ConfirmProvider, Toaster } from '@portcullis/ui';
import { FleetTable } from './fleet-table';
import { OpProgressProvider } from '../op/op-progress-context';
import { linkHref } from '../../test/test-render';
import { running } from '../op/test-fixtures';
import { FAILED_OP_ID, fleetList, heldMajor } from './test-fixtures';
import { json, makeSession, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';

function stubWide(wide: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('min-width: 768px') ? wide : false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

beforeEach(() => stubWide(true));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function serve(list: UpdatesList) {
  const log = { previews: [] as string[], ops: [] as string[] };
  mockApi({
    'GET /api/session': () => json(makeSession()),
    'GET /api/updates': () => json(list),
    'GET /api/instances/immich/update': () => {
      log.previews.push('immich');
      return json(heldMajor({ instance: 'immich', kind: 'minor' }));
    },
    'GET /api/instances/firefly-iii/op': () => json(running()),
    'GET /api/instances/gitea/op': (req) => {
      log.ops.push(new URL(req.url).searchParams.get('op_id') ?? '');
      return json({ ...running(), op_id: FAILED_OP_ID, running: false, ok: false, error: 'gitea: not healthy within 10 min' });
    },
  });
  return log;
}

function renderFleet(list: UpdatesList) {
  return renderWithSession(
    <ConfirmProvider>
      <OpProgressProvider>
        <FleetTable list={list} />
      </OpProgressProvider>
      <Toaster />
    </ConfirmProvider>
  );
}

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const rows = () => [...document.querySelectorAll<HTMLElement>('[data-upd-row]')];
const rowOf = (id: string) => q(`[data-upd-row="${id}"]`)!;

/** Filled badges (Badge renders rounded-full); the outline "mail provider" tag has no fill. */
const colouredBadges = (el: HTMLElement) =>
  [...el.querySelectorAll<HTMLElement>('.rounded-full')].filter((b) => /(^|\s)bg-/.test(b.className));

describe('<FleetTable>', () => {
  it('rows and actions match the mockup', async () => {
    serve(fleetList());
    renderFleet(fleetList());
    await waitFor(() => expect(rows()).toHaveLength(7));
    expect(q('[data-upd-fleet]')).toBeTruthy();
    expect(rows().map((r) => r.dataset.updRow)).toEqual([
      'firefly-iii', 'immich', 'nextcloud', 'vaultwarden', 'gitea', 'wikijs', 'stalwart',
    ]);
    expect([...document.querySelectorAll('thead th')].map((th) => th.textContent)).toEqual([
      'Instance', 'Status', 'Kind', 'Changes', 'Mode', 'Actions',
    ]);
    expect(document.querySelectorAll('thead th')[5]!.firstElementChild!.className).toMatch(/sr-only/);

    // The instance links to its page.
    expect(linkHref(within(rowOf('immich')).getByRole('link', { name: 'immich' }))).toBe('/apps/instance/?id=immich');

    // immich: Update… with its kind; changes are changeText lines; mode short with the long title.
    const one = q<HTMLButtonElement>('[data-upd-one="immich"]')!;
    expect(one).toHaveTextContent('Update…');
    expect(one).toHaveAttribute('data-kind', 'minor');
    expect(within(rowOf('immich')).getByText('server v2.3.1 → v2.4.0')).toBeTruthy();
    expect(within(rowOf('immich')).getByText('machine-learning v2.3.1 → v2.4.0')).toBeTruthy();
    const mode = within(rowOf('immich')).getByText('automatic: patch + minor');
    expect(mode).toHaveAttribute('title', "Automatic: patch and minor updates (the default) — change it on the app's page");
    expect(within(rowOf('immich')).getByText('applied in the next window 03:00–05:00')).toBeTruthy();

    // gitea: a Review… link to its Updates tab.
    expect(linkHref(within(rowOf('gitea')).getByRole('link', { name: 'Review…' }))).toBe('/apps/instance/?id=gitea&tab=updates');
    // wikijs: Database…
    expect(linkHref(within(rowOf('wikijs')).getByRole('link', { name: 'Database…' }))).toBe('/apps/instance/?id=wikijs&tab=database');
    // stalwart: the mail provider tag and its Mail tab link.
    expect(within(rowOf('stalwart')).getByText('mail provider')).toBeTruthy();
    const mail = q<HTMLAnchorElement>('[data-upd-mail]')!;
    expect(linkHref(mail)).toBe('/apps/instance/?id=stalwart&tab=mail');
    expect(mail).toHaveTextContent('Update on Mail tab');
    expect(within(rowOf('stalwart')).queryByText('mail provider')).toBeTruthy();

    // immich's Update… reads a fresh preview, then the row's confirm (the old msg) opens.
    await userEvent.click(one);
    const confirmDialog = await screen.findByRole('dialog');
    expect(within(confirmDialog).getByRole('heading', { name: 'Update immich?' })).toBeTruthy();
    expect(confirmDialog).toHaveTextContent('Update immich (minor)?');
    expect(within(confirmDialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await userEvent.click(within(confirmDialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // firefly-iii: Show progress opens the sheet on its op.
    const show = within(rowOf('firefly-iii')).getByRole('button', { name: 'Show progress' });
    expect(within(rowOf('firefly-iii')).getByText(/Downloading the new images \(2 of 8\)/)).toBeTruthy();
    expect(q('[data-upd-now="firefly-iii"]')).toBeTruthy();
    await userEvent.click(show);
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());
  });

  it('the failed and database rows say when and what, as drawn', async () => {
    const log = serve(fleetList());
    renderFleet(fleetList());
    await waitFor(() => expect(rows()).toHaveLength(7));
    const gitea = rowOf('gitea').querySelectorAll('td')[1]!;
    expect(gitea).toHaveTextContent('Paused: the last update failed rolled back today 03:12 · why');
    expect(within(gitea).getByText('03:12').tagName).toBe('CODE');
    const wikijs = rowOf('wikijs').querySelectorAll('td')[1]!;
    expect(wikijs).toHaveTextContent('Database upgrade first the app update waits for db PostgreSQL 16 → 18');
    expect(within(wikijs).getByText('db').tagName).toBe('CODE');

    // "why" opens the failed op's record in the progress sheet.
    await userEvent.click(within(gitea).getByRole('button', { name: 'why' }));
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());
    expect(log.ops).toContain(FAILED_OP_ID);
  });

  it('phone: the failed and database cards say when and what, as drawn', async () => {
    stubWide(false);
    serve(fleetList());
    renderFleet(fleetList());
    await waitFor(() => expect(rows()).toHaveLength(7));
    expect(rowOf('gitea')).toHaveTextContent('Paused: the last update failed and was rolled back (03:12)');
    expect(within(rowOf('gitea')).getByText('03:12').tagName).toBe('CODE');
    expect(rowOf('wikijs')).toHaveTextContent('Database upgrade first: db PostgreSQL 16 → 18');
  });

  it('the row menu links to the Updates tab, the mode and the backups', async () => {
    serve(fleetList());
    renderFleet(fleetList());
    await waitFor(() => expect(rows()).toHaveLength(7));
    await userEvent.click(within(rowOf('immich')).getByRole('button', { name: 'More for immich' }));
    const menu = await screen.findByRole('menu');
    expect(linkHref(within(menu).getByRole('menuitem', { name: "Open immich's Updates tab" }))).toBe(
      '/apps/instance/?id=immich&tab=updates'
    );
    expect(linkHref(within(menu).getByRole('menuitem', { name: 'Change update mode…' }))).toBe(
      '/apps/instance/?id=immich&tab=updates#upd-mode'
    );
    expect(within(menu).getByRole('menuitem', { name: 'Backups of immich' })).toHaveAttribute(
      'href',
      '/backups/?instance=immich'
    );
  });

  it('Update… runs the update flow: a refusal shows inline next to the button', async () => {
    const list = fleetList();
    const log = { previews: [] as string[] };
    mockApi({
      'GET /api/session': () => json(makeSession()),
      'GET /api/updates': () => json(list),
      'GET /api/instances/immich/update': () => {
        log.previews.push('immich');
        return json(heldMajor({ instance: 'immich', kind: 'minor', refusals: ['another operation of immich is running'] }));
      },
    });
    renderFleet(list);
    await waitFor(() => expect(rows()).toHaveLength(7));
    await userEvent.click(q('[data-upd-one="immich"]')!);
    const alert = await within(rowOf('immich')).findByRole('alert');
    expect(alert).toHaveTextContent('another operation of immich is running');
    expect(log.previews).toEqual(['immich']);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    // Not a pending database upgrade: the button stays enabled.
    expect(q('[data-upd-one="immich"]')).toBeEnabled();
  });

  it('Update… says Checking… (disabled, aria-busy) until the fresh preview is in; the confirm then has its plan_hash', async () => {
    const list = fleetList();
    let release!: () => void;
    const starts: unknown[] = [];
    let previews = 0;
    mockApi({
      'GET /api/session': () => json(makeSession()),
      'GET /api/updates': () => json(list),
      'GET /api/instances/immich/update': async () => {
        previews += 1;
        await new Promise<void>((r) => (release = r));
        return json(heldMajor({ instance: 'immich', kind: 'minor', plan_hash: 'fresh-hash' }));
      },
      'POST /api/instances/immich/update': async (req) => {
        starts.push(await req.json());
        return json({ op_id: 'op1', op: 'update', instance: 'immich', poll: '/api/instances/immich/op?op_id=op1' }, 202);
      },
      'GET /api/instances/immich/op': () => json(running()),
    });
    renderFleet(list);
    await waitFor(() => expect(rows()).toHaveLength(7));
    const one = () => q<HTMLButtonElement>('[data-upd-one="immich"]')!;
    await userEvent.click(one());
    await waitFor(() => expect(one()).toHaveTextContent('Checking…'));
    expect(one()).toBeDisabled();
    expect(one()).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByRole('dialog')).toBeNull();
    // A second click while checking reads no second preview.
    await userEvent.click(one());
    expect(previews).toBe(1);

    release();
    const dialog = await screen.findByRole('dialog');
    expect(one()).toHaveTextContent('Update…');
    expect(one()).not.toHaveAttribute('aria-busy');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Update immich' }));
    await waitFor(() => expect(starts).toEqual([{ plan_hash: 'fresh-hash' }]));
  });

  it('status is text; at most two badges per row', async () => {
    serve(fleetList());
    renderFleet(fleetList());
    await waitFor(() => expect(rows()).toHaveLength(7));
    for (const r of rows()) {
      const cells = r.querySelectorAll('td');
      const status = cells[1]!;
      // The status cell carries no badge but security.
      const statusBadges = [...status.querySelectorAll('.rounded-full')];
      expect(statusBadges.every((b) => b.textContent === 'security')).toBe(true);
      expect(colouredBadges(r).length).toBeLessThanOrEqual(2);
    }
    expect(rowOf('nextcloud').querySelectorAll('td')[1]).toHaveTextContent(
      'Held: major update waits for you: its mode applies patch + minor only'
    );
    // vaultwarden: the kind and security, both badges.
    const vw = rowOf('vaultwarden');
    expect(within(vw).getByText('security').className).toMatch(/bg-danger/);
    expect(within(vw).getByText('patch').className).toMatch(/bg-surface-2/);
    expect(within(vw).getByText(/held 9 days, past the 7-day security delay/)).toBeTruthy();
    expect(within(rowOf('immich')).getByText('minor').className).toMatch(/bg-info/);
    expect(within(rowOf('nextcloud')).getByText('major').className).toMatch(/bg-danger/);
  });

  it('up-to-date toggle', async () => {
    serve(fleetList());
    renderFleet(fleetList());
    await waitFor(() => expect(rows()).toHaveLength(7));
    const toggle = q<HTMLButtonElement>('[data-upd-toggle-current]')!;
    expect(toggle.parentElement).toHaveTextContent('14 apps are up to date (hidden). Show them');
    await userEvent.click(toggle);
    expect(rows()).toHaveLength(21);
    expect(q('[data-upd-toggle-current]')!.parentElement).toHaveTextContent('14 apps are up to date. Hide them');
    await userEvent.click(q('[data-upd-toggle-current]')!);
    expect(rows()).toHaveLength(7);
  });

  it('an empty fleet and an all-current fleet', async () => {
    const empty = { ...fleetList(), instances: [] };
    serve(empty);
    const first = renderFleet(empty);
    await waitFor(() => expect(screen.getByText('No instances.')).toBeTruthy());
    first.unmount();
    const current = { ...fleetList(), instances: fleetList().instances.filter((u) => u.status === 'current') };
    serve(current);
    renderFleet(current);
    await waitFor(() => expect(screen.getByText('Every app is up to date.')).toBeTruthy());
    expect(q('[data-upd-toggle-current]')!.parentElement).toHaveTextContent('14 apps are up to date (hidden). Show them');
  });

  it('a running batch: available rows say wait for the batch', async () => {
    const list = { ...fleetList(), batch: { op: 'update_batch', at: new Date().toISOString(), ok: false, running: true, steps: [] } };
    serve(list);
    renderFleet(list);
    await waitFor(() => expect(rows()).toHaveLength(7));
    expect(within(rowOf('immich')).getByText('wait for the batch')).toBeTruthy();
    expect(q('[data-upd-one]')).toBeNull();
  });

  it('a status it does not know shows as "Unknown status: <raw>", never "Up to date"', async () => {
    for (const wide of [true, false]) {
      stubWide(wide);
      const list = fleetList();
      list.instances = list.instances.map((u) => (u.instance === 'immich' ? ({ ...u, status: 'exploded' } as unknown as typeof u) : u));
      serve(list);
      renderFleet(list);
      await waitFor(() => expect(rowOf('immich')).toBeTruthy());
      expect(rowOf('immich')).toHaveTextContent('Unknown status: exploded');
      expect(rowOf('immich')).not.toHaveTextContent('Up to date');
      cleanup();
    }
  });

  it('the running spinners turn only without reduced motion', async () => {
    for (const wide of [true, false]) {
      stubWide(wide);
      serve(fleetList());
      renderFleet(fleetList());
      await waitFor(() => expect(rows()).toHaveLength(7));
      const spinners = [...rowOf('firefly-iii').querySelectorAll('svg.lucide-loader-circle, svg.lucide-loader2, svg[class*="animate-spin"]')];
      expect(spinners.length).toBeGreaterThan(0);
      for (const s of spinners) {
        expect(s.getAttribute('class')).toMatch(/(^|\s)motion-safe:animate-spin(\s|$)/);
        expect(s.getAttribute('class')).not.toMatch(/(^|\s)animate-spin(\s|$)/);
      }
      cleanup();
    }
  });

  it('phone: rows stack as cards, as drawn', async () => {
    stubWide(false);
    serve(fleetList());
    renderFleet(fleetList());
    await waitFor(() => expect(rows()).toHaveLength(7));
    expect(document.querySelector('table')).toBeNull();
    const vw = rowOf('vaultwarden');
    expect(within(vw).getByRole('link', { name: 'vaultwarden' })).toBeTruthy();
    expect(within(vw).getByText('security')).toBeTruthy();
    expect(within(vw).getByText('Mode: manual')).toBeTruthy();
    expect(within(rowOf('immich')).getByRole('button', { name: 'Update…' })).toHaveAttribute('data-upd-one', 'immich');
    expect(within(rowOf('stalwart')).getByText('mail provider')).toBeTruthy();
  });

  it('the inline buttons and the row menu are at least 44px touch targets', async () => {
    stubWide(false);
    serve(fleetList());
    const phone = renderFleet(fleetList());
    await waitFor(() => expect(rows()).toHaveLength(7));
    expect(q<HTMLButtonElement>('[data-upd-toggle-current]')!.style.minHeight).toBe('var(--pc-touch)');
    const more = within(rowOf('immich')).getByRole('button', { name: 'More for immich' });
    expect(more.style.minHeight).toBe('var(--pc-touch)');
    expect(more.style.minWidth).toBe('var(--pc-touch)');
    phone.unmount();

    // "why" is on the desktop note.
    stubWide(true);
    serve(fleetList());
    renderFleet(fleetList());
    await waitFor(() => expect(rows()).toHaveLength(7));
    expect(within(rowOf('gitea')).getByRole('button', { name: 'why' }).style.minHeight).toBe('var(--pc-touch)');
  });
});
