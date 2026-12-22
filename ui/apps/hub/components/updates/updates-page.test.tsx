// Review Focus 4: the maintenance window is server time. The browser's
// timezone is set far from UTC, and the HH:MM must still show verbatim.
process.env.TZ = 'Pacific/Auckland';

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { UpdatesList } from '@portcullis/api';
import { ConfirmProvider, Toaster } from '@portcullis/ui';
import UpdatesRoute from '../../app/updates/page';
import { OpProgressProvider } from '../op/op-progress-context';
import { batchList, fleetList } from './test-fixtures';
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

type Opts = { list?: UpdatesList; apply?: () => Response };

function serve(opts: Opts = {}) {
  const log = { applies: [] as unknown[], syncs: [] as unknown[] };
  mockApi({
    'GET /api/session': () => json(makeSession()),
    'GET /api/updates': () => json(opts.list ?? fleetList()),
    'GET /api/settings/updates': () => json({ window_start: '03:00', window_end: '05:00', security_days: 7 }),
    'POST /api/updates/apply': async (req) => {
      log.applies.push(await req.json());
      return opts.apply ? opts.apply() : json({ op_id: 'b1', op: 'update_batch', instance: '_updates', poll: '' }, 202);
    },
    'POST /api/sources/sync': async (req) => {
      log.syncs.push(await req.json());
      return json({ name: 'portcullis-templates', ok: true });
    },
  });
  return log;
}

function renderPage() {
  return renderWithSession(
    <ConfirmProvider>
      <OpProgressProvider>
        <UpdatesRoute />
      </OpProgressProvider>
      <Toaster />
    </ConfirmProvider>
  );
}

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);

async function loaded() {
  await waitFor(() => expect(document.querySelectorAll('[data-upd-row]')).toHaveLength(7));
}

describe('<UpdatesPage>', () => {
  it('renders in #updates-root', async () => {
    serve();
    renderPage();
    await loaded();
    const root = q('#updates-root')!;
    expect(within(root).getByRole('heading', { level: 1, name: 'Updates' })).toBeTruthy();
    expect(root.querySelector('[data-upd-fleet]')).toBeTruthy();
    expect(within(root).getByRole('heading', { level: 2, name: 'Maintenance window' })).toBeTruthy();
    expect(q('[data-upd-status]')).toHaveTextContent(
      '7 apps wait for an update (2 major) · 1 database upgrade · templates checked today 14:02 · maintenance window 03:00–05:00 server time'
    );
  });

  it('server time is never converted', async () => {
    expect(new Date('2026-12-22T03:00:00Z').getHours()).not.toBe(3); // the TZ is in effect
    serve();
    renderPage();
    await loaded();
    expect(q('[data-upd-status]')!.textContent).toContain('03:00–05:00 server time');
    expect(within(q('[data-upd-status]')!).getByText('03:00–05:00').tagName).toBe('CODE');
  });

  it('Check posts /api/sources/sync', async () => {
    const log = serve();
    renderPage();
    await loaded();
    expect(q('[data-upd-fleet]')).toBeTruthy();
    const check = q<HTMLButtonElement>('[data-upd-check]')!;
    expect(check).toHaveTextContent('Check for updates');
    await userEvent.click(check);
    await waitFor(() => expect(log.syncs).toEqual([{}]));
    expect(await screen.findByText('Templates checked')).toBeTruthy();
  });

  it('header actions: minors enabled, majors-too lists the majors, hidden while a batch runs', async () => {
    serve();
    const first = renderPage();
    await loaded();
    expect(q('[data-upd-all]')).toHaveTextContent('Update all minors…');
    expect(q('[data-upd-all]')).toBeEnabled();
    expect(q('[data-upd-all-major]')).toHaveAttribute('data-majors', 'nextcloud');
    first.unmount();

    const none = fleetList();
    none.instances = none.instances.filter((u) => u.kind !== 'patch' && u.kind !== 'minor');
    none.batch = { op: 'update_batch', at: new Date().toISOString(), ok: false, running: true, steps: [] };
    serve({ list: none });
    renderPage();
    await waitFor(() => expect(document.querySelectorAll('[data-upd-row]')).toHaveLength(2));
    expect(q('[data-upd-all]')).toBeDisabled();
    expect(q('[data-upd-all-major]')).toBeNull();
  });

  it('minors confirm lists the five apps and says Update 5 apps', async () => {
    const log = serve({ list: batchList() });
    renderPage();
    await waitFor(() => expect(q('[data-upd-all]')).toBeEnabled());
    await userEvent.click(q('[data-upd-all]')!);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Update all patch and minor updates?' })).toBeTruthy();
    expect(dialog).toHaveTextContent(
      'Apply every patch and minor update now, one app at a time? Each app stops while it is backed up and updated.'
    );
    const items = within(dialog).getAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual([
      'firefly-iii patch',
      'immich minor',
      'vaultwarden patch',
      'jellyfin patch',
      'mealie minor',
    ]);
    expect(within(items[1]!).getByText('minor').className).toMatch(/bg-info/);
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Update 5 apps' }));
    await waitFor(() => expect(log.applies).toEqual([{ kind: 'minor' }]));
    expect(await screen.findByText('Updating…')).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('majors-too confirm names nextcloud and paperless-ngx with their changes and says Update 7 apps', async () => {
    const log = serve({ list: batchList() });
    renderPage();
    await waitFor(() => expect(q('[data-upd-all-major]')).toBeTruthy());
    expect(q('[data-upd-all-major]')).toHaveAttribute('data-majors', 'nextcloud,paperless-ngx');
    expect(q('[data-upd-all-major]')).toHaveTextContent('Update all (majors too)…');
    await userEvent.click(q('[data-upd-all-major]')!);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Update every app, majors included?' })).toBeTruthy();
    expect(dialog).toHaveTextContent(
      'Apply every update now, majors included, one app at a time? Major updates may change how these apps behave:'
    );
    expect(within(dialog).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'nextcloud app 32.0.4 → 33.0.1, redis 7.4.2 → 8.0.3',
      'paperless-ngx webserver 2.14.7 → 3.0.0',
    ]);
    expect(dialog).toHaveTextContent(
      'Each app stops while it is backed up and updated, and is rolled back on failure. 5 patch or minor updates run too.'
    );
    const go = within(dialog).getByRole('button', { name: 'Update 7 apps' });
    // Teal, not red: a failed update rolls back.
    expect(go.className).toMatch(/bg-accent/);
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await userEvent.click(go);
    await waitFor(() => expect(log.applies).toEqual([{ kind: 'major' }]));
    expect(await screen.findByText('Updating…')).toBeTruthy();
  });

  it('a 409 on apply stays in the dialog', async () => {
    const log = serve({ list: batchList(), apply: () => json({ error: 'an update batch is already running' }, 409) });
    renderPage();
    await waitFor(() => expect(q('[data-upd-all]')).toBeEnabled());
    await userEvent.click(q('[data-upd-all]')!);
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Update 5 apps' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('an update batch is already running');
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(log.applies).toEqual([{ kind: 'minor' }]);
    expect(screen.queryByText('Updating…')).toBeNull();
  });

  it('phone: secondary actions in the ⋯ sheet', async () => {
    stubWide(false);
    const log = serve();
    renderPage();
    await loaded();
    expect(q('[data-upd-status]')).toHaveTextContent(
      '7 apps wait (2 major) · 1 database upgrade · checked 14:02 · window 03:00–05:00'
    );
    expect(q('[data-upd-all]')).toBeTruthy();
    expect(q('[data-upd-check]')).toBeNull();
    expect(q('[data-upd-all-major]')).toBeNull();
    const more = screen.getByRole('button', { name: 'More update actions' });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(more);
    const sheet = await screen.findByRole('dialog', { name: 'Update actions' });
    expect(within(sheet).getByRole('button', { name: 'Check for updates' })).toHaveAttribute('data-upd-check');
    expect(within(sheet).getByRole('button', { name: 'Update all (majors too)…' })).toHaveAttribute(
      'data-majors',
      'nextcloud'
    );
    expect(within(sheet).getByRole('link', { name: 'Maintenance window' })).toHaveAttribute('href', '#upd-window');
    await userEvent.click(within(sheet).getByRole('button', { name: 'Check for updates' }));
    await waitFor(() => expect(log.syncs).toEqual([{}]));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Update actions' })).toBeNull());
  });

  it('the page passes vitest-axe', async () => {
    serve();
    const { container } = renderPage();
    await loaded();
    await waitFor(() => expect(q('#upd-win-start')).toBeTruthy());
    // jsdom has no canvas: axe's colour-contrast rule can't run here.
    expect((await axe(container, { rules: { 'color-contrast': { enabled: false } } })).violations).toEqual([]);
  });
});
