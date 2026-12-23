import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, cleanup, waitFor, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DBBatchItem, DBBatchPreview, OpRecord, UpdatesList } from '@portcullis/api';
import { ConfirmProvider, Toaster, TypedConfirmProvider, freshAuth, cancelFreshAuth } from '@portcullis/ui';
import { DatabaseUpgrades } from './database-upgrades';
import { fleetList } from './test-fixtures';
import { linkHref } from '../../test/test-render';
import { IMPERSONATING, json, makeSession, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';

vi.mock('@portcullis/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@portcullis/ui')>()),
  freshAuth: vi.fn(),
  cancelFreshAuth: vi.fn(),
}));

const freshAuthMock = vi.mocked(freshAuth);
const cancelMock = vi.mocked(cancelFreshAuth);

const PHRASE = 'upgrade the databases of 2 apps';
const FRESH_AUTH = {
  authorize_url: 'https://sso.example.test/realms/portcullis/protocol/openid-connect/auth',
  client_id: 'hub-fresh-auth',
  redirect_uri: 'https://hub.example.test/',
};
const PROOF = { code: 'the-code', code_verifier: 'the-verifier', nonce: 'the-nonce' };

function item(instance: string, service: string, engine: string, from: string, to: string, refusals: string[] = []): DBBatchItem {
  return {
    instance,
    plan_hash: `${instance}-plan`,
    refusals,
    services: [
      {
        service,
        engine,
        from,
        to,
        volume: `${instance}_${service}`,
        volume_key: service,
        from_image: `${engine}:${from}`,
        to_image: `${engine}:${to}`,
        helper: '',
        from_path: '/var/lib/old',
        to_path: '/var/lib/new',
        database_only_backup: false,
      },
    ],
  };
}

/** major-confirm.html's preview: wikijs and mealie run, matomo is refused. */
function preview(over: Partial<DBBatchPreview> = {}): DBBatchPreview {
  return {
    items: [
      item('wikijs', 'db', 'postgres', '16', '18'),
      item('mealie', 'postgres', 'postgres', '17', '18'),
      item('matomo', 'db', 'mariadb', '10.11', '11.8', ['matomo is being backed up']),
    ],
    plan_hash: 'dbplan-7a1c',
    typed: PHRASE,
    fresh_auth: FRESH_AUTH,
    ...over,
  };
}

function stubWide(wide: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('min-width: 768px') ? wide : false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

beforeEach(() => {
  stubWide(true);
  freshAuthMock.mockReset();
  cancelMock.mockReset();
  freshAuthMock.mockResolvedValue({ kind: 'proof', proof: PROOF });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type Opts = {
  preview?: DBBatchPreview;
  post?: () => Response;
  record?: OpRecord;
  impersonating?: boolean;
};

function serve(opts: Opts = {}) {
  const log = { posts: [] as unknown[], records: [] as string[] };
  mockApi({
    'GET /api/session': () =>
      json(makeSession(opts.impersonating ? { impersonation: IMPERSONATING } : {})),
    'GET /api/updates': () => json(fleetList()),
    'GET /api/updates/db-upgrades': () => json(opts.preview ?? preview()),
    'POST /api/updates/db-upgrades': async (req) => {
      log.posts.push(await req.json());
      return opts.post ? opts.post() : json({ op_id: 'd1', op: 'db_upgrade_batch', instance: '_updates', poll: '' }, 202);
    },
    'GET /api/instances/wikijs/op': (req) => {
      log.records.push(new URL(req.url).search);
      return json(opts.record);
    },
  });
  return log;
}

function renderSection(list: UpdatesList = fleetList()) {
  return renderWithSession(
    <ConfirmProvider>
      <TypedConfirmProvider>
        <span data-upd-db-probe="" />
        <DatabaseUpgrades list={list} />
        <Toaster />
      </TypedConfirmProvider>
    </ConfirmProvider>
  );
}

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);

/** The section, once the session is in. */
async function section() {
  await waitFor(() => expect(q('[data-upd-databases]')).toBeTruthy());
  return q('[data-upd-databases]')!;
}

/** Upgrade all databases… → the typed confirm, once its preview is in. */
async function openConfirm() {
  await userEvent.click(await screen.findByRole('button', { name: 'Upgrade all databases…' }));
  await waitFor(() => expect(q('[data-upd-db-dialog]')).toBeTruthy());
}

async function typePhrase() {
  await userEvent.type(q<HTMLInputElement>('#cf-typed')!, PHRASE);
}

/** A list whose database batch is running or ended. */
function withDBBatch(running: boolean, steps: NonNullable<UpdatesList['batch']>['steps']): UpdatesList {
  return {
    ...fleetList(),
    batch: { op: 'db_upgrade_batch', op_id: 'd1', at: new Date().toISOString(), ok: !running, running, steps },
  };
}

describe('<DatabaseUpgrades>', () => {
  it('rows show state words and Open links', async () => {
    serve();
    renderSection();
    const sec = await section();
    expect(within(sec).getByRole('heading', { level: 2, name: 'Database upgrades' })).toBeTruthy();
    expect(sec).toHaveTextContent(
      "Each upgrade stops its app, takes and verifies a backup, and rolls back on any failure. Run one from the app's Database tab, or all of them, one app after another (the first failure stops the rest)."
    );
    const wikijs = q('[data-upd-db="wikijs/db"]')!;
    expect(wikijs).toHaveTextContent('wikijs');
    expect(within(wikijs).getByText('db').tagName).toBe('CODE');
    expect(wikijs).toHaveTextContent('PostgreSQL');
    expect(within(wikijs).getByText('16 → 18').tagName).toBe('CODE');
    expect(wikijs).toHaveTextContent('app update waiting');
    expect(wikijs).toHaveTextContent('The app keeps its previous template version until its database is upgraded');
    const mealie = q('[data-upd-db="mealie/postgres"]')!;
    expect(mealie).toHaveTextContent('upgrade available');
    expect(mealie).toHaveTextContent('The app runs pinned on its old database server until you upgrade it');
    expect(linkHref(within(wikijs).getByRole('link', { name: 'wikijs' }))).toBe('/apps/instance/?id=wikijs');
    expect(linkHref(wikijs.querySelector('[data-upd-db-open]')!)).toBe('/apps/instance/?id=wikijs&tab=database');
    expect(mealie.querySelector('[data-upd-db-open]')).toHaveTextContent('Open');
    expect(document.querySelector('[data-upd-db-step]')).toBeNull();

    // held and failed, and a server reason, verbatim.
    cleanup();
    const list = fleetList();
    list.databases = [
      { instance: 'gitea', service: 'db', engine: 'postgres', from: '15', to: '17', state: 'held' },
      { instance: 'bookstack', service: 'db', engine: 'mariadb', from: '10.11', to: '11.8', state: 'failed', reason: 'restore backup 2026-12-21T03:04' },
    ];
    renderSection(list);
    await section();
    expect(q('[data-upd-db="gitea/db"]')).toHaveTextContent("won't start");
    expect(q('[data-upd-db="gitea/db"]')).toHaveTextContent(
      "The app won't start until its database is upgraded or a backup is restored"
    );
    expect(q('[data-upd-db="bookstack/db"]')).toHaveTextContent('rollback failed');
    expect(q('[data-upd-db="bookstack/db"]')).toHaveTextContent('restore backup 2026-12-21T03:04');
    // Neither can run from here: no Upgrade all databases….
    expect(q('[data-upd-db-all]')).toBeNull();
  });

  it('is not shown without databases', async () => {
    serve();
    renderSection({ ...fleetList(), databases: [] });
    // The session is in (the shell renders), and still no section.
    await waitFor(() => expect(q('[data-upd-db-probe]')).toBeTruthy());
    expect(q('[data-upd-databases]')).toBeNull();
  });

  it('the button is hidden while a batch runs', async () => {
    serve();
    renderSection(withDBBatch(true, [
      { key: 'database:wikijs', label: 'wikijs', state: 'running', op_id: 'op-wikijs' },
      { key: 'database:mealie', label: 'mealie', state: 'waiting' },
    ]));
    await section();
    expect(q('[data-upd-db-all]')).toBeNull();
    expect(q('[data-upd-db="wikijs/db"] [data-upd-db-step]')).toHaveTextContent('upgrading…');
    expect(q('[data-upd-db="mealie/postgres"] [data-upd-db-step]')).toBeNull();
  });

  it("an ended step shows its detail and one Details per instance, from the step's op record", async () => {
    const record: OpRecord = {
      op: 'db_upgrade',
      op_id: 'op-wikijs',
      at: new Date().toISOString(),
      ok: true,
      running: false,
      steps: [{ key: 'backup', label: 'Backing up and verifying the database', state: 'done' }],
    };
    const log = serve({ record });
    const list = withDBBatch(false, [{ key: 'database:wikijs', label: 'wikijs', state: 'done', detail: 'upgraded to 18', op_id: 'op-wikijs' }]);
    list.databases = [
      ...list.databases,
      { instance: 'wikijs', service: 'cache', engine: 'postgres', from: '16', to: '18', state: 'kept' },
    ];
    renderSection(list);
    await section();
    expect(q('[data-upd-db="wikijs/db"] [data-upd-db-step]')).toHaveTextContent('upgraded to 18');
    // One Details per instance: on its first service's row only.
    expect(document.querySelectorAll('[data-upd-det-toggle="database:wikijs"]')).toHaveLength(1);
    expect(q('[data-upd-db="wikijs/db"] [data-upd-det-toggle]')).toBeTruthy();
    expect(log.records).toEqual([]); // nothing fetched until Details opens
    const toggle = q<HTMLButtonElement>('[data-upd-det-toggle="database:wikijs"]')!;
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByText('Backing up and verifying the database')).toBeTruthy();
    expect(log.records).toEqual(['?op_id=op-wikijs']);
  });

  it('typed confirm: the server phrase, approve enabled only on an exact match', async () => {
    serve();
    renderSection();
    await openConfirm();
    const dialog = screen.getByRole('dialog', { name: 'Upgrade all databases' });
    expect(dialog).toHaveAttribute('data-upd-db-dialog');
    expect(q('[data-upd-db-phrase]')).toHaveTextContent(PHRASE);
    const input = q<HTMLInputElement>('#cf-typed')!;
    expect(input).toHaveAttribute('data-upd-db-typed');
    const go = q<HTMLButtonElement>('#cf-approve[data-upd-db-go]')!;
    expect(go).toBeDisabled();
    await userEvent.type(input, 'upgrade the databases of 2');
    expect(go).toBeDisabled();
    await userEvent.type(input, ' apps');
    expect(go).toBeEnabled();
    await userEvent.type(input, ' ');
    expect(go).toBeDisabled();
    expect(dialog).toHaveTextContent(
      'These upgrades run one app after another. Each app stops while its database is backed up, verified and upgraded, and is rolled back on failure; the first failure stops the rest.'
    );
    expect(dialog).toHaveTextContent("You'll be asked to sign in again (a fresh sign-in) before it starts.");
    expect(freshAuthMock).not.toHaveBeenCalled();
  });

  it("matomo shows won't run with its reason; label says Upgrade 2 databases", async () => {
    serve();
    renderSection();
    await section();
    expect(q('[data-upd-db-box]')).toBeTruthy();
    expect(q('[data-upd-db-all]')).toHaveTextContent('Upgrade all databases…');
    await openConfirm();
    const items = document.querySelectorAll('[data-upd-db-item]');
    expect([...items].map((li) => li.getAttribute('data-upd-db-item'))).toEqual(['wikijs', 'mealie', 'matomo']);
    expect(items[0]).toHaveTextContent('wikijs: db PostgreSQL 16 → 18');
    expect(within(items[0] as HTMLElement).getByText('db').tagName).toBe('CODE');
    expect(items[0]).not.toHaveTextContent("won't run");
    expect(items[2]).toHaveTextContent("matomo: db MariaDB 10.11 → 11.8 won't run matomo is being backed up");
    const go = q('[data-upd-db-go]')!;
    expect(go).toHaveTextContent('Upgrade 2 databases');
    expect(go.className).toContain('bg-danger');
    expect(q('[data-upd-db-cancel]')).toHaveTextContent('Cancel');
  });

  it('freshAuth is called synchronously in the approve click', async () => {
    let started = false;
    freshAuthMock.mockImplementation(() => {
      started = true;
      return new Promise(() => {});
    });
    serve();
    renderSection();
    await openConfirm();
    await typePhrase();
    fireEvent.click(q('#cf-approve')!);
    expect(started).toBe(true);
    expect(freshAuthMock).toHaveBeenCalledWith(FRESH_AUTH);
    // The dialog stays open until the request ends.
    expect(q('[data-upd-db-dialog]')).toBeTruthy();
  });

  it('POST carries the proof and the typed phrase', async () => {
    const log = serve();
    renderSection();
    await openConfirm();
    await typePhrase();
    await userEvent.click(q('#cf-approve')!);
    await waitFor(() =>
      expect(log.posts).toEqual([
        { plan_hash: 'dbplan-7a1c', typed: PHRASE, code: 'the-code', code_verifier: 'the-verifier', nonce: 'the-nonce' },
      ])
    );
    expect(await screen.findByText('Upgrading databases…')).toBeTruthy();
    await waitFor(() => expect(q('[data-upd-db-dialog]')).toBeNull());
    expect(cancelMock).not.toHaveBeenCalled();
  });

  it('an error stays in the dialog', async () => {
    serve({ post: () => json({ error: 'the plan changed: review it again' }, 409) });
    renderSection();
    await openConfirm();
    await typePhrase();
    await userEvent.click(q('#cf-approve')!);
    const alert = await within(screen.getByRole('dialog')).findByRole('alert');
    expect(alert).toHaveTextContent('the plan changed: review it again');
    expect(alert.textContent).not.toContain('the-code');
    expect(alert.textContent).not.toContain('the-verifier');
    expect(q('[data-upd-db-dialog]')).toBeTruthy();
    expect(q('#cf-approve')).toBeEnabled();

    // A fresh-sign-in failure shows the same way.
    freshAuthMock.mockRejectedValueOnce(new Error('The sign-in window was closed: nothing changed.'));
    await userEvent.click(q('#cf-approve')!);
    expect(await within(screen.getByRole('dialog')).findByText('The sign-in window was closed: nothing changed.')).toBeTruthy();
  });

  it('no plan_hash → None of them can run now', async () => {
    serve({
      preview: preview({
        plan_hash: '',
        typed: '',
        items: [item('matomo', 'db', 'mariadb', '10.11', '11.8', ['matomo is being backed up'])],
      }),
    });
    renderSection();
    await openConfirm();
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('None of them can run now.');
    expect(q('[data-upd-db-item="matomo"]')).toHaveTextContent("won't run matomo is being backed up");
    expect(q('#cf-typed')).toBeNull();
    expect(q('#cf-approve')).toBeNull();
    const close = q('[data-upd-db-cancel]')!;
    expect(close).toHaveTextContent('Close');
    await userEvent.click(close);
    await waitFor(() => expect(q('[data-upd-db-dialog]')).toBeNull());
    expect(freshAuthMock).not.toHaveBeenCalled();
  });

  it('no fresh_auth → the inline message', async () => {
    const log = serve({ preview: preview({ fresh_auth: null }) });
    renderSection();
    await openConfirm();
    await typePhrase();
    await userEvent.click(q('#cf-approve')!);
    expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent(
      "Fresh sign-in isn't available: try again in a moment."
    );
    expect(freshAuthMock).not.toHaveBeenCalled();
    expect(log.posts).toEqual([]);
  });

  it('Cancel calls cancelFreshAuth', async () => {
    freshAuthMock.mockImplementation(() => new Promise(() => {}));
    const log = serve();
    renderSection();
    await openConfirm();
    await typePhrase();
    fireEvent.click(q('#cf-approve')!);
    await userEvent.click(q('[data-upd-db-cancel]')!);
    await waitFor(() => expect(q('[data-upd-db-dialog]')).toBeNull());
    expect(cancelMock).toHaveBeenCalledTimes(1);
    expect(log.posts).toEqual([]);
  });

  it('a preview error shows next to the button', async () => {
    mockApi({
      'GET /api/session': () => json(makeSession()),
      'GET /api/updates/db-upgrades': () => json({ error: 'database upgrades are unavailable' }, 503),
    });
    renderSection();
    await userEvent.click(await screen.findByRole('button', { name: 'Upgrade all databases…' }));
    const box = q('[data-upd-db-box]')!;
    expect(await within(box).findByRole('alert')).toHaveTextContent('database upgrades are unavailable');
    expect(q('[data-upd-db-dialog]')).toBeNull();
  });

  it('read-only while impersonating', async () => {
    serve({ impersonating: true });
    renderSection();
    await waitFor(() => expect(q('[data-upd-db-all]')).toBeDisabled());
    expect(q('[data-upd-db-all]')!.closest('[title]')).toHaveAttribute('title', 'Read-only while impersonating');
  });
});
