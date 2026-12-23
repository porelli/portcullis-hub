import { describe, it, expect, vi, afterEach } from 'vitest';
import { screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { DriftAlert } from './drift-alert';
import { AXE_RULES, linkHref, renderApps, serveApps } from '../../test/test-render';
import { appsDrift } from '../../test/fixtures/apps';
import { json } from '../../../../packages/ui/test/session-fixture';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const q = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel);
const find = <T extends Element = HTMLElement>(sel: string) =>
  waitFor(() => {
    const el = q<T>(sel);
    if (!el) throw new Error('no ' + sel);
    return el;
  });
const btn = (id: string, action: string) =>
  q<HTMLButtonElement>(`[data-drift-id="${id}"][data-drift-action="${action}"]`)!;

/** A promise the test settles by hand. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe('<DriftAlert>', () => {
  it('renders the drift items as drawn', async () => {
    serveApps({ 'GET /api/drift': () => json(appsDrift) });
    const { container } = renderApps(<DriftAlert />);
    const box = await find('#drift');
    expect(box).toHaveTextContent('State drift');
    expect(q('[data-drift-recheck]', box)).toHaveTextContent('Re-check');

    const gitea = q('[data-drift-item="gitea"]', box)!;
    expect(linkHref(within(gitea).getByRole('link', { name: 'gitea' }))).toBe('/apps/instance/?id=gitea');
    expect(gitea).toHaveTextContent('disabled, but its containers are running · 2/3 running');
    expect(btn('gitea', 'stop')).toHaveTextContent('Stop & remove…');
    expect(btn('gitea', 'adopt')).toHaveTextContent('Enable…');
    const ha = q('[data-drift-item="homeassistant"]', box)!;
    expect(ha).toHaveTextContent('enabled, but not running · 0/2 running');
    expect(btn('homeassistant', 'start')).toHaveTextContent(/^Start$/);
    expect(btn('homeassistant', 'disable')).toHaveTextContent('Disable…');
    // Disable and Stop & remove are red.
    expect(btn('gitea', 'stop')).toHaveClass('bg-danger');
    expect(btn('homeassistant', 'disable')).toHaveClass('bg-danger');
    expect(btn('homeassistant', 'start')).not.toHaveClass('bg-danger');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('drift: busy words, other buttons disabled, error under the item', async () => {
    const user = userEvent.setup();
    const answer = deferred<Response>();
    serveApps({
      'GET /api/drift': () => json({ ...appsDrift, error: 'Cannot connect to the Docker daemon' }),
      'POST /api/drift/resolve': () => answer.promise,
      'POST /api/drift': () => json(appsDrift),
    });
    renderApps(<DriftAlert />);
    const box = await find('#drift');
    expect(box).toHaveTextContent('Docker unreachable: Cannot connect to the Docker daemon');
    const recheck = q<HTMLButtonElement>('[data-drift-recheck]', box)!;
    expect(recheck).toHaveTextContent('Re-check');
    expect(recheck.querySelector('svg[aria-hidden="true"]')).toBeTruthy();

    await user.click(btn('homeassistant', 'disable'));
    await user.click(await screen.findByRole('button', { name: 'Disable' }));
    await waitFor(() => expect(btn('homeassistant', 'disable')).toHaveTextContent('Disabling…'));
    expect(btn('homeassistant', 'disable')).toBeDisabled();
    expect(btn('homeassistant', 'start')).toBeDisabled();
    // The other item stays usable.
    expect(btn('gitea', 'stop')).toBeEnabled();

    answer.resolve(json({ error: 'port 8123 is already in use by another container' }, 409));
    const item = q('[data-drift-item="homeassistant"]')!;
    await waitFor(() =>
      expect(q('[data-drift-error]', item)).toHaveTextContent('port 8123 is already in use by another container')
    );
    expect(q('[data-drift-error]', item)).toHaveAttribute('role', 'alert');
    expect(btn('homeassistant', 'disable')).toHaveTextContent('Disable…');
    expect(btn('homeassistant', 'disable')).toBeEnabled();
    expect(btn('homeassistant', 'start')).toBeEnabled();
  });

  it('busy words per action: Applying…, Disabling… for stop, <Label>… otherwise', async () => {
    const user = userEvent.setup();
    const pending = new Promise<Response>(() => {});
    const drift = {
      ...appsDrift,
      items: [
        { ...appsDrift.items[0]!, id: 'a', actions: ['apply' as const] },
        { ...appsDrift.items[0]!, id: 'b', actions: ['stop' as const] },
        { ...appsDrift.items[0]!, id: 'c', actions: ['start' as const] },
      ],
    };
    serveApps({ 'GET /api/drift': () => json(drift), 'POST /api/drift/resolve': () => pending });
    renderApps(<DriftAlert />);
    await find('#drift');
    expect(btn('a', 'apply')).toHaveTextContent('Apply settings…');
    await user.click(btn('a', 'apply'));
    await user.click(await screen.findByRole('button', { name: 'Apply settings' }));
    await waitFor(() => expect(btn('a', 'apply')).toHaveTextContent('Applying…'));
    await user.click(btn('b', 'stop'));
    await user.click(await screen.findByRole('button', { name: 'Stop & remove' }));
    await waitFor(() => expect(btn('b', 'stop')).toHaveTextContent('Disabling…'));
    await user.click(btn('c', 'start'));
    await waitFor(() => expect(btn('c', 'start')).toHaveTextContent('Start…'));
  });

  it('drift confirm uses the old words; Cancel focused; no POST on cancel', async () => {
    const user = userEvent.setup();
    const sent = serveApps({ 'GET /api/drift': () => json(appsDrift) });
    renderApps(<DriftAlert />);
    await find('#drift');

    await user.click(btn('homeassistant', 'disable'));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading')).toHaveTextContent('Disable homeassistant?');
    expect(dialog).toHaveTextContent('Disable homeassistant and remove its containers?');
    expect(dialog).toHaveTextContent('Its data, settings and backups are kept; Enable starts it again.');
    expect(within(dialog).getByText('homeassistant', { selector: '.font-mono' })).toBeTruthy();
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
    await waitFor(() => expect(cancel).toHaveFocus());
    expect(within(dialog).getByRole('button', { name: 'Disable' })).toHaveClass('bg-danger');
    await user.click(cancel);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await user.click(btn('gitea', 'stop'));
    let d = await screen.findByRole('dialog');
    expect(d).toHaveTextContent('Stop and remove the containers of gitea?');
    expect(within(d).getByRole('button', { name: 'Stop & remove' })).toHaveClass('bg-danger');
    await user.click(within(d).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await user.click(btn('gitea', 'adopt'));
    d = await screen.findByRole('dialog');
    expect(d).toHaveTextContent('Mark gitea as enabled (runs compose up)?');
    expect(within(d).getByRole('button', { name: 'Enable' })).not.toHaveClass('bg-danger');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    expect(sent.filter((s) => s.method === 'POST')).toEqual([]);
  });

  it('Start runs without a confirm and toasts "<id>: start done"', async () => {
    const user = userEvent.setup();
    const sent = serveApps({
      'GET /api/drift': () => json(appsDrift),
      'POST /api/drift/resolve': () => json({ action: 'start', id: 'homeassistant', status: 'started' }),
      'GET /api/instances': () => json([]),
      'GET /api/instances/ops': () => json({}),
    });
    renderApps(<DriftAlert />);
    await find('#drift');
    await user.click(btn('homeassistant', 'start'));
    expect(await screen.findByText('homeassistant: start done')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sent.find((s) => s.method === 'POST')).toMatchObject({
      path: '/api/drift/resolve',
      body: { id: 'homeassistant', action: 'start' },
    });
  });

  it('an OpError answer opens the op error dialog, not the inline line', async () => {
    const user = userEvent.setup();
    serveApps({
      'GET /api/drift': () => json(appsDrift),
      'POST /api/drift/resolve': () =>
        json({ error: 'compose up failed', op: 'start', output: 'exit 1', rolled_back: true }, 500),
      'POST /api/drift': () => json(appsDrift),
      'GET /api/instances': () => json([]),
      'GET /api/instances/ops': () => json({}),
    });
    renderApps(<DriftAlert />);
    await find('#drift');
    await user.click(btn('homeassistant', 'start'));
    const dlg = await screen.findByRole('dialog', { name: 'homeassistant: start failed' });
    expect(dlg).toHaveTextContent('compose up failed — rolled back: the previous state was put back.');
    expect(q('[data-drift-error]', q('[data-drift-item="homeassistant"]')!)).not.toBeVisible();
    await user.click(q<HTMLButtonElement>('[data-op-error-close]')!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(btn('homeassistant', 'start')).toHaveFocus();
  });

  it('drift 404 shows inline and re-checks', async () => {
    const user = userEvent.setup();
    let gets = 0;
    const sent = serveApps({
      'GET /api/drift': () => (gets++, json(appsDrift)),
      'POST /api/drift/resolve': () => json({ error: 'gitea has no drift' }, 404),
      'POST /api/drift': () => json(appsDrift),
      'GET /api/instances': () => json([]),
      'GET /api/instances/ops': () => json({}),
    });
    renderApps(<DriftAlert />);
    await find('#drift');
    await user.click(btn('gitea', 'adopt'));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Enable' }));

    const item = q('[data-drift-item="gitea"]')!;
    await waitFor(() => expect(q('[data-drift-error]', item)).toHaveTextContent('gitea has no drift'));
    // A re-check runs (POST /api/drift); the buttons come back; no toast.
    await waitFor(() => expect(sent.some((s) => s.method === 'POST' && s.path === '/api/drift')).toBe(true));
    expect(sent.find((s) => s.method === 'POST' && s.path === '/api/drift')!.body).toBeUndefined();
    expect(btn('gitea', 'adopt')).toBeEnabled();
    expect(btn('gitea', 'stop')).toBeEnabled();
    expect(document.querySelector('[data-sonner-toast]')).toBeNull();
    // The re-check's answer is the report: it isn't read again with a GET.
    await new Promise((r) => setTimeout(r, 50));
    expect(gets).toBe(1);
  });

  it('a refusal stays when the re-check drops its item (the last one): dismiss, or the next action, clears it', async () => {
    const user = userEvent.setup();
    const onlyGitea = { ...appsDrift, items: [appsDrift.items[0]!] };
    let report = onlyGitea;
    serveApps({
      'GET /api/drift': () => json(report),
      'POST /api/drift/resolve': () => json({ error: 'gitea has no drift' }, 404),
      'POST /api/drift': () => json({ checked_at: appsDrift.checked_at, items: [] }),
      'GET /api/instances': () => json([]),
      'GET /api/instances/ops': () => json({}),
    });
    renderApps(<DriftAlert />);
    await find('[data-drift-item="gitea"]');
    await user.click(btn('gitea', 'adopt'));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Enable' }));

    // The re-check answered no items: the box stays with "<id>: <message>".
    await waitFor(() => expect(q('[data-drift-item="gitea"]')).toBeNull());
    const line = await find('#drift [data-drift-error="gitea"]');
    expect(line).toHaveAttribute('role', 'alert');
    expect(line).toHaveTextContent('gitea: gitea has no drift');
    await user.click(screen.getByRole('button', { name: 'Dismiss the message about gitea' }));
    await waitFor(() => expect(document.querySelector('#drift')).toBeNull());
    cleanup();

    // With other items left, the next action (Re-check here) clears it.
    report = appsDrift;
    serveApps({
      'GET /api/drift': () => json(report),
      'POST /api/drift/resolve': () => json({ error: 'gitea has no drift' }, 404),
      'POST /api/drift': () => json({ ...appsDrift, items: [appsDrift.items[1]!] }),
      'GET /api/instances': () => json([]),
      'GET /api/instances/ops': () => json({}),
    });
    renderApps(<DriftAlert />);
    await find('[data-drift-item="gitea"]');
    await user.click(btn('gitea', 'adopt'));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Enable' }));
    await find('#drift [data-drift-error="gitea"]');
    await user.click(q<HTMLButtonElement>('[data-drift-recheck]')!);
    await waitFor(() => expect(q('[data-drift-error="gitea"]')).toBeNull());
    expect(q('[data-drift-item="homeassistant"]')).toBeTruthy();
  });

  it('Re-check posts /api/drift; no box without items or error', async () => {
    const user = userEvent.setup();
    const sent = serveApps({
      'GET /api/drift': () => json(appsDrift),
      'POST /api/drift': () => json({ checked_at: appsDrift.checked_at, items: [] }),
      'GET /api/instances': () => json([]),
      'GET /api/instances/ops': () => json({}),
    });
    renderApps(<DriftAlert />);
    const box = await find('#drift');
    await user.click(q<HTMLButtonElement>('[data-drift-recheck]', box)!);
    await waitFor(() => expect(document.querySelector('#drift')).toBeNull());
    expect(sent.find((s) => s.method === 'POST')).toMatchObject({ path: '/api/drift', body: undefined });
  });
});
