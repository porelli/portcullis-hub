import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { CatalogEntry, InstanceDefaults, InstanceView, ManifestOption, OpRecord, RuntimeInfo, ServersPage, UsageView } from '@portcullis/api';
import { useSetupLauncher, type SetupLauncher } from '../apps/launchers';
import { PageFlashNotice, usePageFlashFor } from '../instance/page-flash';
import { useDeletedResult } from '../delete/deleted-result';
import { renderPage } from '../../test/instance-render';
import { AXE_RULES, panelWith, portDef, stubWide, type Sent } from '../../test/test-render';
import { appsCatalog, appsDirectory, jellyfinEnableRecord } from '../../test/fixtures/apps';
import { pageServers, primaryOnly } from '../../test/fixtures/instance';
import { json, makeSession, mockApi, type Route } from '../../../../packages/ui/test/session-fixture';

const nav = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/marketplace',
  useRouter: () => ({ push: nav.push, replace: () => {} }),
}));

beforeEach(() => {
  stubWide(true);
  nav.push.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const GiB = 2 ** 30;
const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const qa = (sel: string) => Array.from(document.querySelectorAll<HTMLElement>(sel));
const find = <T extends Element = HTMLElement>(sel: string) =>
  waitFor(() => {
    const el = q<T>(sel);
    if (!el) throw new Error('no ' + sel);
    return el;
  });
const posts = (sent: Sent[], path: string) => sent.filter((s) => s.method === 'POST' && s.path === path);

// ── fixtures (setup.html's Nextcloud) ──
const office: ManifestOption = {
  key: 'office',
  label: 'Office suite',
  type: 'enum',
  setup: true,
  default: 'collabora',
  options: [
    { value: 'collabora', label: 'Collabora' },
    { value: 'none', label: 'None' },
  ],
  profile_memory: { collabora: { bytes: GiB, services: ['office'] } },
} as ManifestOption;
const location: ManifestOption = { key: 'data_location', label: 'Data location', type: 'text', setup: true, fixed_after_start: true, default: '/srv/family' } as ManifestOption;
const team: ManifestOption = { key: 'team', label: 'Team', type: 'group', setup: true } as ManifestOption;
const quota: ManifestOption = { key: 'quota', label: 'Quota', type: 'size', setup: true, default: '10GiB' } as ManifestOption;
const trash: ManifestOption = { key: 'trash', label: 'Trash', type: 'size', setup: true } as ManifestOption;

function nextcloud(options: ManifestOption[] = [location, office]): CatalogEntry {
  const base = appsCatalog.nextcloud!;
  return {
    ...base,
    source: 'portcullis',
    category_label: 'Files & documents',
    manifest: {
      ...base.manifest,
      instances: 'multi',
      auth: { ...base.manifest.auth!, access_group: 'users_nextcloud', admin_group: 'admin_nextcloud', group_admin: true },
      settings: { options },
      resources: { min_memory_mib: 4096 },
    },
  } as CatalogEntry;
}

const docker = { runtime: 'docker' } as RuntimeInfo;
const kube = { runtime: 'kubernetes' } as RuntimeInfo;
const usage = { hosts: { primary: { name: 'primary', memory_bytes: 8 * GiB, mem_used_bytes: 5 * GiB, disk_free_bytes: 400 * GiB } } } as unknown as UsageView;
const taken = [{ id: 'nextcloud', template: 'nextcloud' }, { id: 'nextcloud-family', template: 'nextcloud' }] as InstanceView[];

function defaultsFor(req: Request): InstanceDefaults {
  const u = new URL(req.url);
  const id = u.searchParams.get('id') || '';
  const domain = u.searchParams.get('domain') || 'example.org';
  const suffix = id && id !== 'nextcloud' ? '-' + id.replace(/^nextcloud-/, '') : '';
  return {
    template: 'nextcloud',
    id,
    domain,
    multi: true,
    legacy: false,
    routers: [
      { router: 'office', subdomain: 'office', immutable: false },
      { router: 'web', subdomain: 'cloud', immutable: false },
    ],
    domains: [
      { name: 'example.org', main: true, assignable: true },
      { name: 'family.example.net', main: false, state: 'ready', assignable: true },
    ],
    hosts: { web: 'cloud' + suffix + '.' + domain, office: 'office' + suffix + '.' + domain },
  };
}

function rec(id: string, opId: string, op: string, o: Partial<OpRecord> = {}): OpRecord {
  return { ...jellyfinEnableRecord, op, op_id: opId, running: false, ok: true, steps: [], ...o };
}

interface Serve {
  catalog?: CatalogEntry;
  runtime?: RuntimeInfo;
  servers?: ServersPage;
  create?: Route;
  createRecord?: OpRecord;
  enableRecord?: OpRecord;
  panel?: unknown;
  routes?: Record<string, Route>;
  session?: ReturnType<typeof makeSession>;
}

function serve(o: Serve = {}) {
  const sent: Sent[] = [];
  const all: Record<string, Route> = {
    'GET /api/session': () => json(o.session ?? makeSession()),
    'GET /api/templates': () => json([o.catalog ?? nextcloud()]),
    'GET /api/runtime': () => json(o.runtime ?? docker),
    'GET /api/servers': () => json(o.servers ?? pageServers),
    'GET /api/instances': () => json(taken),
    'GET /api/usage': () => json(usage),
    'GET /api/directory': () => json(appsDirectory),
    'GET /api/instances/defaults': (req) => json(defaultsFor(req)),
    'POST /api/instances': o.create ?? (() => json({ op_id: 'op-create', op: 'create', instance: 'nextcloud-team', poll: '' }, 202)),
    'GET /api/instances/nextcloud-team/op': (req) => {
      const opId = new URL(req.url).searchParams.get('op_id');
      if (opId === 'op-enable') return json(o.enableRecord ?? rec('nextcloud-team', 'op-enable', 'enable', { warnings: ['w2'] }));
      return json(o.createRecord ?? rec('nextcloud-team', 'op-create', 'create', { warnings: ['Group admin_nextcloud-team was created empty: add people on People.'] }));
    },
    'GET /api/instances/nextcloud-team/settings': () => json(o.panel ?? panelWith([])),
    'POST /api/templates/enable': () => json({ op_id: 'op-enable', op: 'enable', instance: 'nextcloud-team', poll: '' }, 202),
    'PUT /api/instances/nextcloud-team/availability': () => json({ priority: 'high' }),
    ...o.routes,
  };
  const wrapped: Record<string, Route> = {};
  for (const [k, r] of Object.entries(all)) {
    wrapped[k] = async (req) => {
      const u = new URL(req.url);
      const text = req.method === 'GET' ? '' : await req.clone().text();
      sent.push({ method: req.method, path: u.pathname, query: u.search, body: text ? JSON.parse(text) : undefined });
      return r(req);
    };
  }
  mockApi(wrapped);
  return sent;
}

const handle: { launcher: SetupLauncher | null } = { launcher: null };
function Opener({ another = true }: { another?: boolean }) {
  const setup = useSetupLauncher();
  React.useEffect(() => {
    handle.launcher = setup;
  });
  return (
    <button type="button" onClick={() => setup.open('nextcloud', { another })}>
      Open setup
    </button>
  );
}
function Flash({ id }: { id: string }) {
  const f = usePageFlashFor(id);
  return f ? <PageFlashNotice flash={f} /> : null;
}

async function openForm(o: { another?: boolean; flash?: boolean } = {}) {
  renderPage(
    <>
      <Opener another={o.another ?? true} />
      {o.flash && <Flash id="nextcloud-team" />}
    </>
  );
  await userEvent.click(await screen.findByRole('button', { name: 'Open setup' }));
  await find('#setup-form');
  // The address rows once the defaults answered.
  await find('#setup-sub-web');
}

async function typeLabel(text: string) {
  const l = q<HTMLInputElement>('#setup-label')!;
  await userEvent.clear(l);
  await userEvent.type(l, text);
}

describe('<SetupDialog>', () => {
  it('sections and hooks', async () => {
    serve();
    await openForm();
    const dlg = screen.getByRole('dialog');
    expect(dlg.id).toBe('inst-modal');
    expect(q('#inst-modal-box')).toBeTruthy();
    expect(within(dlg).getByRole('heading', { name: 'Set up Nextcloud (another instance)' })).toBeTruthy();
    expect(dlg).toHaveTextContent('Nextcloud · Files & documents · from portcullis');
    expect(qa('[data-inst-close="1"]').map((b) => b.textContent)).toEqual(['Cancel', 'Close']);
    for (const sel of ['#setup-label[data-setup-label]', '#setup-id[data-setup-id]', '[data-setup-warn="id"]', '[data-setup-hosts]', '#setup-domain[data-setup-domain]',
      '#setup-sub-web[data-setup-sub="web"]', '#setup-sub-office[data-setup-sub="office"]', '#setup-server[data-setup-server]', '[data-setup-groups-mode]',
      '[data-setup-derived]', '[data-setup-existing]', '#setup-users[data-setup-group="users"]', '#setup-admins[data-setup-group="admins"]',
      '[data-setup-opt="office"]', '[data-setup-opt="data_location"]', '[data-setup-go="start"]', '[data-setup-go="save"]', '[data-setup-err="general"]',
      '[data-setup-err="label"]', '[data-setup-err="id"]', '[data-setup-err="hosts"]', '[data-setup-err="server"]', '[data-setup-err="users"]',
      '[data-setup-err="admins"]', '[data-setup-err="groups"]', '[data-setup-err="setup:office"]'])
      expect(q(sel), sel).toBeTruthy();
    // Every error slot is an inline alert, hidden until it says something.
    for (const s of qa('[data-setup-err]')) {
      expect(s).toHaveAttribute('role', 'alert');
      expect(s.hidden).toBe(true);
    }
    // The address: the subdomain per router, ".<domain>" after it, the defaults filled in.
    expect(q('[data-setup-domain-name]')).toHaveTextContent('.example.org');
    expect(Array.from(q<HTMLSelectElement>('#setup-domain')!.options).map((x) => x.textContent)).toEqual(['example.org (main)', 'family.example.net (ready)']);
    await waitFor(() => expect(q<HTMLInputElement>('#setup-sub-web')!.value).toBe('cloud'));
    // The server select: servers.js's words.
    expect(Array.from(q<HTMLSelectElement>('#setup-server')!.options).map((x) => [x.value, x.textContent])).toEqual([
      ['', 'primary'],
      ['nas-garage', 'nas-garage — docker amd64, 410.0 GB free, 8.6 GB memory'],
    ]);
    expect(q('#setup-priority')).toBeNull();
    // The setup choices, the memory hint and the resource warning (setup.html).
    expect(q('[data-setup-opt="data_location"]')).toHaveTextContent('🔒 fixed after the first start (changing it would mean moving the data)');
    expect(q('[data-setup-opt="office"]')).toHaveTextContent('Change it any time in Settings.');
    await waitFor(() => expect(q('[data-setup-opt="office"] [data-mem-hint="collabora"]')).toHaveTextContent('Collabora adds up to 1 GiB of memory (office).'));
    expect(dlg).toHaveTextContent('This app needs about 4 GiB of RAM; this server has 3 GiB. It may not start or may slow other apps.');
    // The footer.
    expect(dlg).toHaveTextContent('Nothing starts until you press Start.');
    expect(q('[data-setup-go="start"]')).toHaveTextContent('Start');
    expect(q('[data-setup-go="save"]')).toHaveTextContent('Save without starting');
    expect((await axe(document.body, AXE_RULES)).violations).toEqual([]);
    // Cancel creates nothing.
    await userEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('a single-server Hub shows no server choice', async () => {
    serve({ servers: primaryOnly });
    await openForm();
    expect(q('[data-setup-server]')).toBeNull();
  });

  it('id derives from the label; first instance id is locked', async () => {
    const sent = serve();
    await openForm();
    const id = q<HTMLInputElement>('#setup-id')!;
    await typeLabel('Équipe Zürich');
    expect(id.value).toBe('nextcloud-equipe-zurich');
    expect(q('[data-setup-derived]')).toHaveTextContent(
      'users: users_nextcloud-equipe-zurich · admins: admin_nextcloud-equipe-zurich — created empty; add people on People.'
    );
    // The defaults refresh follows (debounced) and re-fills the hostnames.
    await waitFor(() => expect(sent.some((s) => s.path === '/api/instances/defaults' && s.query.includes('id=nextcloud-equipe-zurich'))).toBe(true));
    await waitFor(() => expect(q<HTMLInputElement>('#setup-sub-web')!.value).toBe('cloud-equipe-zurich'));
    // A hostname the admin typed is never overwritten.
    await userEvent.clear(q('#setup-sub-web')!);
    await userEvent.type(q('#setup-sub-web')!, 'files');
    // An id already taken is said early.
    // (Selected and typed over: an emptied id is derived again at once.)
    await userEvent.tripleClick(id);
    await userEvent.keyboard('nextcloud-family');
    expect(q('[data-setup-warn="id"]')).toHaveTextContent('instance nextcloud-family already exists: pick another id.');
    expect(q<HTMLElement>('[data-setup-warn="id"]')!.hidden).toBe(false);
    // Edited: the label no longer derives it; cleared: derived again.
    await typeLabel('Other');
    expect(id.value).toBe('nextcloud-family');
    await userEvent.clear(id);
    expect(id.value).toBe('nextcloud-other');
    await waitFor(() => expect(sent.some((s) => s.query.includes('id=nextcloud-other'))).toBe(true));
    await new Promise((r) => setTimeout(r, 50));
    expect(q<HTMLInputElement>('#setup-sub-web')!.value).toBe('files');
    cleanup();

    // Install…: the first instance keeps the template id, read-only, 🔒 with why.
    serve();
    await openForm({ another: false });
    expect(screen.getByRole('heading', { name: 'Set up Nextcloud' })).toBeTruthy();
    const first = q<HTMLInputElement>('#setup-id')!;
    expect(first.value).toBe('nextcloud');
    expect(first.readOnly).toBe(true);
    expect(screen.getByRole('dialog')).toHaveTextContent("🔒 The first instance of Nextcloud keeps the app's id.");
    await typeLabel('Family');
    expect(first.value).toBe('nextcloud');
    expect(q('[data-setup-derived]')).toHaveTextContent('users_nextcloud / admin_nextcloud are created empty if missing');
  });

  it('existing groups show users and admins pickers', async () => {
    const sent = serve();
    await openForm();
    const users = q<HTMLInputElement>('#setup-users')!;
    const admins = q<HTMLInputElement>('#setup-admins')!;
    expect(users).toBeDisabled();
    expect(admins).toBeDisabled();
    expect(q('[data-setup-existing]')).toHaveTextContent('Not a built-in, administrator or permission group.');
    expect(q('[data-setup-existing]')).toHaveTextContent('Any existing group.');
    expect(q('[data-setup-existing]')).toHaveTextContent("Chosen once: it can't change later, and deleting the instance never deletes these groups.");
    const [, existing] = qa('[data-setup-groups-mode]') as HTMLInputElement[];
    await userEvent.click(existing!);
    expect(users).toBeEnabled();
    expect(admins).toBeEnabled();
    // Both are 3c's group pickers.
    expect(users).toHaveAttribute('data-pick', 'group');
    expect(admins).toHaveAttribute('data-pick', 'group');
    // Missing: said before sending.
    await typeLabel('Team');
    await userEvent.click(q('[data-setup-go="save"]')!);
    expect(await find('[data-setup-err="users"]:not([hidden])')).toHaveTextContent('choose the group whose people can use it');
    expect(q('[data-setup-err="admins"]')).toHaveTextContent('choose the group whose people administer it');
    expect(posts(sent, '/api/instances')).toEqual([]);
    await userEvent.type(users, 'family');
    await userEvent.type(admins, 'lldap_admin');
    await userEvent.click(q('[data-setup-go="save"]')!);
    await waitFor(() => expect(posts(sent, '/api/instances')).toHaveLength(1));
    expect(posts(sent, '/api/instances')[0]!.body).toMatchObject({ groups: { mode: 'existing', users: 'family', admins: 'lldap_admin' } });
  });

  it('refusals land next to their fields', async () => {
    // The mockup's four: the id taken, a hostname used, a setup choice refused, the general syncing error.
    const answers: Array<[unknown, number]> = [
      [{ error: 'instance nextcloud-family already exists: pick another id.', field: 'id', code: 'id_taken' }, 409],
      [{ error: 'family-office.example.org is used by collabora.', field: 'hosts.office', code: 'host_used' }, 409],
      [{ error: 'setting office: office needs the “office” host router.', field: 'setup.office', code: 'bad_setup' }, 400],
      [{ error: 'the template source is syncing; try again in a minute.' }, 409],
    ];
    let n = 0;
    serve({ create: () => json(...answers[n++]!) });
    await openForm();
    await typeLabel('Family');
    const cases: Array<[string, string]> = [
      ['id', 'instance nextcloud-family already exists: pick another id.'],
      ['hosts', 'family-office.example.org is used by collabora.'],
      ['setup:office', 'setting office: office needs the “office” host router.'],
      ['general', 'Not created: the template source is syncing; try again in a minute.'],
    ];
    for (const [slot, text] of cases) {
      await userEvent.click(q('[data-setup-go="start"]')!);
      const el = await find(`[data-setup-err="${slot}"]:not([hidden])`);
      expect(el).toHaveTextContent(text);
      await waitFor(() => expect(el).toHaveFocus());
      // Only that slot speaks; nothing typed is lost.
      expect(qa('[data-setup-err]:not([hidden])')).toHaveLength(1);
      expect(q<HTMLInputElement>('#setup-label')!.value).toBe('Family');
    }
    expect(q('#setup-id')).not.toHaveAttribute('aria-invalid');
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('editing a field clears its error', async () => {
    serve({ create: () => json({ error: 'instance nextcloud-x already exists', field: 'id', code: 'id_taken' }, 409) });
    await openForm();
    await userEvent.click(q('[data-setup-go="start"]')!);
    // Said before sending: the label.
    const lab = await find('[data-setup-err="label"]:not([hidden])');
    expect(lab).toHaveTextContent('give the instance a label');
    expect(q('#setup-label')).toHaveAttribute('aria-invalid', 'true');
    await userEvent.type(q('#setup-label')!, 'X');
    expect(lab.hidden).toBe(true);
    expect(q('#setup-label')).not.toHaveAttribute('aria-invalid');
    // The Hub's: the id.
    await userEvent.click(q('[data-setup-go="start"]')!);
    const idErr = await find('[data-setup-err="id"]:not([hidden])');
    expect(q('#setup-id')).toHaveAttribute('aria-invalid', 'true');
    await userEvent.type(q('#setup-id')!, '2');
    expect(idErr.hidden).toBe(true);
  });

  it('double Start sends one POST', async () => {
    let answer: (r: Response) => void = () => {};
    const sent = serve({ create: () => new Promise<Response>((res) => (answer = res)) });
    await openForm();
    await typeLabel('Team');
    const start = q<HTMLButtonElement>('[data-setup-go="start"]')!;
    await userEvent.click(start);
    await waitFor(() => expect(posts(sent, '/api/instances')).toHaveLength(1));
    // Busy: the footer and × are disabled; a second click, Enter, Escape do nothing.
    expect(start).toBeDisabled();
    expect(q('[data-setup-go="save"]')).toBeDisabled();
    for (const b of qa('[data-inst-close]')) expect(b).toBeDisabled();
    fireEvent.click(start);
    fireEvent.click(q('[data-setup-go="save"]')!);
    fireEvent.submit(q('#setup-form')!);
    await userEvent.keyboard('{Enter}{Escape}');
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(posts(sent, '/api/instances')).toHaveLength(1);
    await act(async () => answer(json({ op_id: 'op-create', op: 'create', instance: 'nextcloud-team', poll: '' }, 202)));
    // One dialog: the form closes and the sheet opens on the create's op.
    await waitFor(() => expect(q('#setup-form')).toBeNull());
    await waitFor(() => expect(sent.some((s) => s.path === '/api/instances/nextcloud-team/op' && s.query.includes('op_id=op-create'))).toBe(true));
    expect(posts(sent, '/api/instances')).toHaveLength(1);
  });

  it('a refusal for a hidden field goes to general and focuses it', async () => {
    let field = 'setup.hidden_choice';
    serve({ servers: primaryOnly, create: () => json({ error: 'refused: ' + field, field, code: 'x' }, 400) });
    await openForm();
    await typeLabel('Team');
    await waitFor(() => expect(q<HTMLInputElement>('#setup-sub-web')!.value).toBe('cloud-team'));
    await userEvent.type(q('#setup-sub-web')!, 'x');
    for (const f of ['setup.hidden_choice', 'server', 'something.new']) {
      field = f;
      await userEvent.click(q('[data-setup-go="start"]')!);
      const g = await find('[data-setup-err="general"]:not([hidden])');
      expect(g).toHaveTextContent('Not created: refused: ' + f);
      await waitFor(() => expect(g).toHaveFocus());
      expect(q<HTMLInputElement>('#setup-label')!.value).toBe('Team');
      expect(q<HTMLInputElement>('#setup-sub-web')!.value).toBe('cloud-teamx');
    }
  });

  it('Save without starting never enables', async () => {
    const sent = serve();
    await openForm({ flash: true });
    await typeLabel('Team');
    await userEvent.selectOptions(q('#setup-server')!, 'nas-garage');
    await userEvent.click(q('[data-setup-go="save"]')!);
    await waitFor(() => expect(posts(sent, '/api/instances')).toHaveLength(1));
    // The old body plus the server; the setup choices' defaults are sent.
    expect(JSON.stringify(posts(sent, '/api/instances')[0]!.body)).toBe(
      '{"template":"nextcloud","id":"nextcloud-team","label":"Team","hosts":{"office":"office-team.example.org","web":"cloud-team.example.org"},' +
        '"groups":{"mode":"new"},"setup":{"data_location":"/srv/family","office":"collabora"},"server":"nas-garage"}'
    );
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith('/apps/instance/?id=nextcloud-team'));
    expect(await find('[data-page-flash]')).toHaveTextContent('Created. Not started.');
    expect(q('[data-page-flash]')).toHaveTextContent('Group admin_nextcloud-team was created empty: add people on People.');
    await new Promise((r) => setTimeout(r, 50));
    expect(posts(sent, '/api/templates/enable')).toEqual([]);
    expect(sent.some((s) => s.path.endsWith('/availability'))).toBe(false);
  });

  it('Start runs the LAN-only check; declined says Created. Not started.', async () => {
    const lan = panelWith([portDef('SMB_PORT', { label: 'SMB', default: 445 })]);
    const sent = serve({ panel: lan });
    await openForm({ flash: true });
    await typeLabel('Team');
    await userEvent.click(q('[data-setup-go="start"]')!);
    const cancel = await find<HTMLButtonElement>('[data-lan-cancel]');
    expect(await find('[data-page-flash]')).toHaveTextContent('Created. Starting it…');
    await userEvent.click(cancel);
    await waitFor(() => expect(q('[data-page-flash]')).toHaveTextContent('Created. Not started.'));
    expect(posts(sent, '/api/templates/enable')).toEqual([]);
    cleanup();

    // No LAN-only port: enabled, and the page says so once the enable ended.
    const sent2 = serve();
    await openForm({ flash: true });
    await typeLabel('Team');
    await userEvent.click(q('[data-setup-go="start"]')!);
    await waitFor(() => expect(posts(sent2, '/api/templates/enable')).toHaveLength(1));
    expect(posts(sent2, '/api/templates/enable')[0]!.body).toEqual({ id: 'nextcloud-team' });
    await waitFor(() => expect(q('[data-page-flash]')).toHaveTextContent('Nextcloud · Team is set up and running.'));
    expect(q('[data-page-flash]')).toHaveTextContent('Group admin_nextcloud-team was created empty: add people on People.');
    expect(q('[data-page-flash]')).toHaveTextContent('w2');
    cleanup();

    // An enable that fails lands on the page with its notice.
    serve({ enableRecord: rec('nextcloud-team', 'op-enable', 'enable', { ok: false, error: 'compose up failed' }) });
    await openForm({ flash: true });
    await typeLabel('Team');
    await userEvent.click(q('[data-setup-go="start"]')!);
    await waitFor(() => expect(q('[data-page-flash]')).toHaveTextContent("Created, but it didn't start: the instance stays created and stopped."));
    expect(q('[data-page-flash]')).toHaveTextContent('compose up failed');
    cleanup();

    // A create that failed starts nothing (the sheet shows it).
    nav.push.mockReset();
    const sent4 = serve({ createRecord: rec('nextcloud-team', 'op-create', 'create', { ok: false, error: 'pull failed' }) });
    await openForm({ flash: true });
    await typeLabel('Team');
    await userEvent.click(q('[data-setup-go="start"]')!);
    await waitFor(() => expect(sent4.some((s) => s.query.includes('op_id=op-create'))).toBe(true));
    await new Promise((r) => setTimeout(r, 50));
    expect(posts(sent4, '/api/templates/enable')).toEqual([]);
    expect(nav.push).not.toHaveBeenCalled();
  });

  it('cancel during create starts nothing', async () => {
    let answer: (r: Response) => void = () => {};
    const sent = serve({ create: () => new Promise<Response>((res) => (answer = res)) });
    await openForm({ flash: true });
    await typeLabel('Team');
    await userEvent.click(q('[data-setup-go="start"]')!);
    await waitFor(() => expect(posts(sent, '/api/instances')).toHaveLength(1));
    // Another setup replaces the form while the create is sent.
    act(() => handle.launcher!.open('nextcloud', { another: true }));
    await waitFor(() => expect(q<HTMLInputElement>('#setup-label')!.value).toBe(''));
    await act(async () => answer(json({ op_id: 'op-create', op: 'create', instance: 'nextcloud-team', poll: '' }, 202)));
    await waitFor(() => expect(q('[data-page-flash]')).toHaveTextContent('Created. Not started.'));
    await new Promise((r) => setTimeout(r, 50));
    expect(posts(sent, '/api/templates/enable')).toEqual([]);
    expect(sent.some((s) => s.path.endsWith('/settings'))).toBe(false);
    // The new form stays open.
    expect(q('#setup-form')).toBeTruthy();
  });

  it('setup choices use the settings editors', async () => {
    // TestSettingsSetupEditors: a group option carries the picker, a size default "10GiB" shows in its unit.
    serve({ catalog: nextcloud([team, quota, trash, office]) });
    await openForm();
    const ed = (k: string) => q(`[data-setup-opt="${k}"] [data-ed="${k}"][data-where="setup"]`)!;
    expect(ed('team').querySelector('[data-pick="group"]')).toBeTruthy();
    expect(ed('quota').querySelector<HTMLInputElement>('[data-part="num"]')!.value).toBe('10');
    expect(ed('quota').querySelector<HTMLSelectElement>('[data-part="unit"]')!.value).toBe('GiB');
    expect(ed('office').querySelector('[data-part="enum"]')).toBeTruthy();
    // An optional size left empty is sent as nothing; the others are sent.
    const sent = serve({ catalog: nextcloud([team, quota, trash, office]) });
    await typeLabel('Team');
    await userEvent.click(q('[data-setup-go="save"]')!);
    await waitFor(() => expect(posts(sent, '/api/instances')).toHaveLength(1));
    expect((posts(sent, '/api/instances')[0]!.body as { setup: unknown }).setup).toEqual({ quota: 10 * GiB, office: 'collabora' });
  });

  it('kube shows Priority instead of Server', async () => {
    const sent = serve({ runtime: kube });
    await openForm();
    expect(q('[data-setup-server]')).toBeNull();
    const pri = q<HTMLSelectElement>('#setup-priority[data-setup-priority]')!;
    expect(pri.value).toBe('normal');
    expect(Array.from(pri.options).map((o) => o.textContent)).toEqual(['Critical', 'High', 'Normal', 'Low']);
    expect(screen.getByRole('dialog')).toHaveTextContent('Change it, and where it runs, later under Availability.');
    await typeLabel('Team');
    await userEvent.selectOptions(pri, 'high');
    await userEvent.click(q('[data-setup-go="start"]')!);
    await waitFor(() => expect(posts(sent, '/api/templates/enable')).toHaveLength(1));
    // Not in the create's body: a PUT after the create, before anything starts.
    expect(posts(sent, '/api/instances')[0]!.body).not.toHaveProperty('priority');
    const put = sent.findIndex((s) => s.method === 'PUT');
    expect(sent[put]).toMatchObject({ path: '/api/instances/nextcloud-team/availability', body: { priority: 'high', runs_on: { mode: 'anywhere' } } });
    expect(put).toBeLessThan(sent.findIndex((s) => s.path === '/api/templates/enable'));
  });

  it('a refused priority starts nothing', async () => {
    const sent = serve({
      runtime: kube,
      routes: { 'PUT /api/instances/nextcloud-team/availability': () => json({ error: 'priority must be one of critical, high, normal, low' }, 400) },
    });
    await openForm({ flash: true });
    await typeLabel('Team');
    await userEvent.selectOptions(q('#setup-priority')!, 'low');
    await userEvent.click(q('[data-setup-go="start"]')!);
    await waitFor(() => expect(q('[data-page-flash]')).toHaveTextContent('Created, not started: priority kept at Normal: priority must be one of'));
    expect(posts(sent, '/api/templates/enable')).toEqual([]);
  });

  it('phone: footer stacked, Start on top', async () => {
    stubWide(false);
    serve();
    await openForm();
    const footer = q('[data-setup-footer]')!;
    // Stacked in reverse: the last button (Start) is drawn first, each full width.
    expect(footer.className).toContain('flex-col-reverse');
    const buttons = Array.from(footer.querySelectorAll('button'));
    expect(buttons.map((b) => b.textContent)).toEqual(['Cancel', 'Save without starting', 'Start']);
    for (const b of buttons) expect(b.className).toContain('w-full');
    // A sheet from the bottom.
    expect(screen.getByRole('dialog').className).toContain('bottom-0');
    expect((await axe(document.body, AXE_RULES)).violations).toEqual([]);
  });
});

describe('<SetupRun> watchers end', () => {
  it("the enable's record gone (404): the page says so and the polling stops", async () => {
    const sent = serve({
      routes: {
        'GET /api/instances/nextcloud-team/op': (req) => {
          const opId = new URL(req.url).searchParams.get('op_id');
          if (opId === 'op-enable') return json({ error: 'no such operation' }, 404);
          return json(rec('nextcloud-team', 'op-create', 'create'));
        },
      },
    });
    await openForm({ flash: true });
    await typeLabel('Team');
    await userEvent.click(q('[data-setup-go="start"]')!);
    await waitFor(() => expect(posts(sent, '/api/templates/enable')).toHaveLength(1));
    await waitFor(() => expect(q('[data-page-flash]')).toHaveTextContent("Its start can't be followed any more"), { timeout: 4000 });
    // Close the sheet: only the watcher could still poll.
    const close = q<HTMLButtonElement>('[data-opp-close]');
    if (close) await userEvent.click(close);
    const reads = () => sent.filter((s) => s.query.includes('op_id=op-enable')).length;
    const settled = reads();
    await new Promise((r) => setTimeout(r, 2500));
    expect(reads()).toBeLessThanOrEqual(settled + 1);
  });

  it("another op's record for the create never counts as its end: nothing starts", async () => {
    const sent = serve({
      createRecord: rec('nextcloud-team', 'op-other', 'restart', { ok: true }),
    });
    await openForm({ flash: true });
    await typeLabel('Team');
    await userEvent.click(q('[data-setup-go="start"]')!);
    await waitFor(() => expect(sent.some((s) => s.query.includes('op_id=op-create'))).toBe(true));
    await new Promise((r) => setTimeout(r, 1500));
    expect(posts(sent, '/api/templates/enable')).toEqual([]);
    expect(nav.push).not.toHaveBeenCalled();
  });
});

describe('<SetupDialog> while Start runs', () => {
  it('nothing can be edited until the Hub answers; a refusal gives the fields back', async () => {
    let answer: (r: Response) => void = () => {};
    serve({ create: () => new Promise<Response>((r) => (answer = r)) });
    await openForm();
    await typeLabel('Team');
    await userEvent.click(q('[data-setup-go="start"]')!);
    await waitFor(() => expect(q<HTMLInputElement>('#setup-label')).toBeDisabled());
    expect(q<HTMLInputElement>('#setup-sub-web')).toBeDisabled();
    expect(q<HTMLFieldSetElement>('[data-setup-fields]')!.disabled).toBe(true);
    answer(json({ error: 'the template source is syncing; try again in a minute' }, 409));
    await waitFor(() => expect(q<HTMLInputElement>('#setup-label')).toBeEnabled());
    expect(q<HTMLInputElement>('#setup-label')!.value).toBe('Team');
    expect(q('[data-setup-err="general"]')).toHaveTextContent('the template source is syncing');
  });
});

describe('<SetupLauncherProvider> and an old delete result', () => {
  it('a new create for the id forgets the result of its old delete', async () => {
    serve();
    function Recorded() {
      const r = useDeletedResult('nextcloud-team');
      return (
        <>
          <button type="button" onClick={() => r.set({ name: 'Nextcloud · Team', warnings: [], noBackup: true })}>
            Record
          </button>
          <span data-has-result={r.result ? 'yes' : 'no'} />
        </>
      );
    }
    renderPage(
      <>
        <Opener />
        <Recorded />
      </>
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Record' }));
    expect(q('[data-has-result]')).toHaveAttribute('data-has-result', 'yes');
    await userEvent.click(screen.getByRole('button', { name: 'Open setup' }));
    await find('#setup-sub-web');
    await typeLabel('Team');
    await userEvent.click(q('[data-setup-go="save"]')!);
    await waitFor(() => expect(q('[data-has-result]')).toHaveAttribute('data-has-result', 'no'));
  });
});
