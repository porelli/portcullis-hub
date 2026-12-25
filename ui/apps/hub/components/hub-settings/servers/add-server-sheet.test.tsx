/**
 * Plan 7f Task 6: <AddServerSheet kind sites onAdded onClose> (was
 * web/servers.js's inline add forms, addBody and fresh('add'); the form
 * half of TestClusterNodeAddDialog): Id and Name, a cluster node's
 * Placement, the fresh line; Add opens the sign-in window inside the
 * click, then POSTs addBody with the proof; the answer goes to the join
 * dialog once, never into a cache.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { QueryClient } from '@tanstack/react-query';
import { READ_ONLY_REASON, cancelFreshAuth } from '@portcullis/ui';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { fakePopup } from '../../ssh/test-helpers';
import { SERVER_NOTICE } from '../../../lib/hub-settings/servers/model';
import { AddServerSheet, NO_ID, type Added } from './add-server-sheet';
import { JoinCodeDialog } from './join-code-dialog';
import { renderServers, serveServers, writes } from './test-helpers';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/settings',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

const CODE = 'pcj1.SECRET-JOIN-CODE';
const EXPIRES = new Date().getUTCFullYear() + '-11-16T10:15:00Z';

beforeEach(() => {
  stubWide(true);
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  cancelFreshAuth();
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** The section's side: the sheet, then the join dialog from its answer. */
function Harness({ kind, onClose }: { kind: 'worker' | 'cluster-node'; onClose?: () => void }) {
  const [open, setOpen] = React.useState<'add' | Added | null>('add');
  if (open === 'add')
    return (
      <AddServerSheet
        kind={kind}
        sites={['main', 'fsn']}
        onAdded={(a) => setOpen(a)}
        onClose={() => {
          setOpen(null);
          onClose?.();
        }}
      />
    );
  if (open) return <JoinCodeDialog id={open.id} answer={open.answer} node={open.node} onClose={() => setOpen(null)} />;
  return null;
}

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const opts = (sel: string) => [...q<HTMLSelectElement>(sel)!.options].map((o) => [o.value, o.textContent]);

function cacheHoldsCode(client: QueryClient): boolean {
  return JSON.stringify([
    client
      .getQueryCache()
      .getAll()
      .map((x) => [x.queryKey, x.state.data]),
    client
      .getMutationCache()
      .getAll()
      .map((m) => [m.state.data, m.state.variables]),
  ]).includes(CODE);
}

describe('<AddServerSheet>', () => {
  it('worker: fields, the fresh line, Add opens the sign-in window in the click', async () => {
    const { open, answer } = fakePopup();
    const sent = serveServers(
      {
        'POST /api/servers': () =>
          json({ code: CODE, expires_at: EXPIRES, op_id: 'abc', op: 'server_enrol', poll: '/api/servers/lab/op?op_id=abc' }, 201),
      },
      { fresh: true }
    );
    const { baseElement, client } = renderServers(<Harness kind="worker" />);
    const sheet = await screen.findByRole('dialog', { name: 'Add a server' });
    const form = sheet.querySelector('[data-srv-add]')!;
    expect(form).not.toBeNull();
    expect(form.hasAttribute('data-srv-kind')).toBe(false);
    expect(sheet.textContent).toContain('Settings → Servers');

    const id = q<HTMLInputElement>('#srv-add-id')!;
    expect(id.hasAttribute('data-srv-add-id')).toBe(true);
    expect(id.maxLength).toBe(32);
    expect(within(sheet).getByLabelText('Id')).toBe(id);
    expect(sheet.textContent).toContain('It never changes.');
    const name = q<HTMLInputElement>('[data-srv-add-name]')!;
    expect(within(sheet).getByLabelText('Name')).toBe(name);
    // No placement on a worker.
    for (const h of ['role', 'class', 'site', 'ingress', 'storage', 'public']) expect(q(`[data-srv-add-${h}]`)).toBeNull();
    expect(q('[data-srv-server-notice]')).toBeNull();
    expect(sheet.textContent).toContain(
      'You get a one-time join code for ./portcullis worker join on the new server. It expires in 15 minutes.'
    );
    expect(sheet.textContent).toContain('Adding a server needs a fresh sign-in. The sign-in window opens when you click Add.');
    const add = within(sheet).getByRole('button', { name: 'Add server' });
    expect(add.getAttribute('data-srv-act')).toBe('add');
    expect(add.querySelector('svg')).not.toBeNull();
    expect(within(sheet).getByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);

    await userEvent.type(id, ' lab ');
    await userEvent.type(name, 'Lab box');
    fireEvent.click(add);
    // fresh('add'): the window opened inside the click, before any request.
    expect(open).toHaveBeenCalledTimes(1);
    expect(writes(sent)).toEqual([]);
    await answer('proof-add');
    await waitFor(() => expect(writes(sent)).toHaveLength(1));
    const w = writes(sent)[0]!;
    expect(w.path).toBe('/api/servers');
    expect(Object.keys(w.body!).sort()).toEqual(['code', 'code_verifier', 'id', 'name', 'nonce']);
    expect(w.body).toMatchObject({ id: 'lab', name: 'Lab box', code: 'proof-add' });

    // The answer closes the sheet and opens the join dialog.
    const dialog = await screen.findByRole('dialog', { name: 'Join code for lab' });
    expect(screen.queryByRole('dialog', { name: 'Add a server' })).toBeNull();
    expect(dialog.querySelector('[data-srv-code]')?.textContent).toBe(CODE);
    expect(cacheHoldsCode(client)).toBe(false);
    expect(location.href).not.toContain(CODE);

    await userEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(q('[data-srv-code-dialog]')).toBeNull());
    expect(document.documentElement.outerHTML).not.toContain(CODE);
    expect(cacheHoldsCode(client)).toBe(false);
  });

  it('node: placement fields, sites list, notice', async () => {
    const { open, answer } = fakePopup();
    const sent = serveServers(
      {
        'POST /api/servers': () =>
          json(
            {
              code: CODE,
              expires_at: EXPIRES,
              op_id: 'abc',
              op: 'node_join',
              poll: '/api/servers/n4/op?op_id=abc',
              role: 'server',
              class: 'home',
              site: 'main',
              ingress: false,
              storage: false,
              warnings: [],
              notice: SERVER_NOTICE,
              command: 'curl -fsSL https://example.org/node/join.sh | sudo sh',
            },
            201
          ),
        'GET /api/servers/n4/op': () => json({ op_id: 'abc', op: 'node_join', ok: false, running: true, steps: [] }),
      },
      { fresh: true }
    );
    const { baseElement } = renderServers(<Harness kind="cluster-node" />);
    const sheet = await screen.findByRole('dialog', { name: 'Add a cluster node' });
    expect(sheet.textContent).toContain('Settings → Servers (Kubernetes)');
    expect(q('[data-srv-add]')?.getAttribute('data-srv-kind')).toBe('cluster-node');
    expect(q<HTMLInputElement>('#srv-add-id')!.maxLength).toBe(31);
    expect(within(sheet).getByRole('heading', { name: 'Placement' })).toBeTruthy();
    expect(opts('[data-srv-add-role]')).toEqual([
      ['', 'suggested (server)'],
      ['server', 'server'],
      ['agent', 'agent'],
    ]);
    expect(opts('[data-srv-add-class]')).toEqual([
      ['', 'home (default)'],
      ['cloud', 'cloud'],
      ['small', 'small'],
    ]);
    for (const k of ['ingress', 'storage'])
      expect(opts(`[data-srv-add-${k}]`)).toEqual([
        ['', 'default'],
        ['true', 'yes'],
        ['false', 'no'],
      ]);
    const site = q<HTMLInputElement>('[data-srv-add-site]')!;
    expect(site.getAttribute('list')).toBe('srv-add-sites');
    const list = q('datalist#srv-add-sites')!;
    expect(list.hasAttribute('data-srv-sites')).toBe(true);
    expect([...list.querySelectorAll('option')].map((o) => o.getAttribute('value'))).toEqual(['main', 'fsn']);
    expect(sheet.textContent).toContain('An existing site, or a new name to start one.');
    const pub = q<HTMLInputElement>('[data-srv-add-public]')!;
    expect(pub.maxLength).toBe(21);
    expect(within(sheet).getByLabelText('Forwarded endpoint (optional)')).toBe(pub);
    expect(sheet.textContent).toContain(
      'Behind NAT, the first node of a site needs one: the router’s public address and the UDP port it forwards to this node’s UDP 51830. A cloud server needs none.'
    );
    const notice = q('[data-srv-server-notice]')!;
    expect(notice.textContent).toContain(SERVER_NOTICE);
    expect(notice.textContent).toContain(
      'The Hub suggests a server while the cluster has fewer than 3 healthy servers, at most 5, spread so no site holds a majority; storage nodes must be at the primary site (main).'
    );
    // Docker workers can't join a Kubernetes cluster.
    expect(sheet.textContent).not.toContain('./portcullis worker join');
    expect(sheet.textContent).toContain('Adding a server needs a fresh sign-in. The sign-in window opens when you click Add node.');
    const add = within(sheet).getByRole('button', { name: 'Add node' });
    expect(add.getAttribute('data-srv-act')).toBe('add');
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);

    // The old addBody: only the fields set, trimmed; storage a boolean.
    await userEvent.type(q<HTMLInputElement>('#srv-add-id')!, ' n4 ');
    await userEvent.selectOptions(q<HTMLSelectElement>('[data-srv-add-role]')!, 'server');
    await userEvent.selectOptions(q<HTMLSelectElement>('[data-srv-add-storage]')!, 'false');
    await userEvent.type(pub, ' 203.0.113.7:40000');
    fireEvent.click(add);
    expect(open).toHaveBeenCalledTimes(1);
    expect(writes(sent)).toEqual([]);
    await answer('proof-node');
    await waitFor(() => expect(writes(sent)).toHaveLength(1));
    const { code, code_verifier, nonce, ...rest } = writes(sent)[0]!.body as Record<string, unknown>;
    expect(code).toBe('proof-node');
    expect(code_verifier).toBeTruthy();
    expect(nonce).toBeTruthy();
    expect(rest).toEqual({
      id: 'n4',
      name: '',
      kind: 'cluster-node',
      role: 'server',
      storage: false,
      public_endpoint: '203.0.113.7:40000',
    });
    const dialog = await screen.findByRole('dialog', { name: 'Join code for a server node' });
    expect(dialog.querySelector('[data-srv-progress]')).not.toBeNull();
  });

  it('empty id refused before the sign-in', async () => {
    const { open } = fakePopup();
    const sent = serveServers({}, { fresh: true });
    renderServers(<Harness kind="worker" />);
    const sheet = await screen.findByRole('dialog', { name: 'Add a server' });
    await userEvent.type(q<HTMLInputElement>('[data-srv-add-name]')!, 'Lab box');
    await userEvent.type(q<HTMLInputElement>('#srv-add-id')!, '   ');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add server' }));
    expect(open).not.toHaveBeenCalled();
    const err = within(sheet).getByRole('alert');
    expect(err.textContent).toBe(NO_ID);
    expect(NO_ID).toBe('Give the server an id.');
    const id = q<HTMLInputElement>('#srv-add-id')!;
    expect(id.getAttribute('aria-invalid')).toBe('true');
    expect((id.getAttribute('aria-describedby') || '').split(' ')).toContain(err.id);
    expect(writes(sent)).toEqual([]);
    // Typing an id clears it.
    await userEvent.type(id, 'lab');
    expect(within(sheet).queryByRole('alert')).toBeNull();
  });

  it('a refusal stays in the sheet; a cancelled sign-in shows nothing', async () => {
    const { answer } = fakePopup();
    serveServers({ 'POST /api/servers': () => json({ error: 'server lab already exists' }, 409) }, { fresh: true });
    renderServers(<Harness kind="worker" />);
    const sheet = await screen.findByRole('dialog', { name: 'Add a server' });
    await userEvent.type(q<HTMLInputElement>('#srv-add-id')!, 'lab');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add server' }));
    await answer();
    expect((await within(sheet).findByRole('alert')).textContent).toContain('server lab already exists');
    expect(screen.getByRole('dialog', { name: 'Add a server' })).toBe(sheet);
    expect(q('[data-srv-code-dialog]')).toBeNull();
    expect(within(sheet).getByRole('button', { name: 'Add server' }).hasAttribute('disabled')).toBe(false);

    // Cancelled: no text.
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add server' }));
    cancelFreshAuth();
    await waitFor(() => expect(within(sheet).queryByRole('alert')).toBeNull());
  });

  it('an answer that arrives after the sheet unmounted is dropped (R19)', async () => {
    const { answer } = fakePopup();
    let release: (r: Response) => void = () => {};
    const sent = serveServers(
      {
        'POST /api/servers': () =>
          new Promise<Response>((resolve) => {
            release = resolve;
          }),
      },
      { fresh: true }
    );
    const onAdded = vi.fn();
    const ctl = { mount: (_v: boolean) => {} };
    function Seam() {
      const [on, setOn] = React.useState(true);
      React.useEffect(() => {
        ctl.mount = setOn;
      }, []);
      return on ? <AddServerSheet kind="worker" sites={['main']} onAdded={onAdded} onClose={() => {}} /> : null;
    }
    const { client } = renderServers(<Seam />);
    const sheet = await screen.findByRole('dialog', { name: 'Add a server' });
    await userEvent.type(q<HTMLInputElement>('#srv-add-id')!, 'lab');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add server' }));
    await answer();
    await waitFor(() => expect(writes(sent)).toHaveLength(1));
    // The seam goes away mid-request (the sub flips), then the answer lands.
    act(() => ctl.mount(false));
    await waitFor(() => expect(q('[data-srv-add]')).toBeNull());
    await act(async () => {
      release(json({ code: CODE, expires_at: EXPIRES, op_id: 'abc', op: 'server_enrol', poll: '/api/servers/lab/op?op_id=abc' }, 201));
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(onAdded).not.toHaveBeenCalled();
    expect(q('[data-srv-code-dialog]')).toBeNull();
    expect(document.documentElement.outerHTML).not.toContain(CODE);
    expect(cacheHoldsCode(client)).toBe(false);
  });

  it('Cancel closes it and sends nothing', async () => {
    const sent = serveServers();
    const onClose = vi.fn();
    renderServers(<Harness kind="worker" onClose={onClose} />);
    const sheet = await screen.findByRole('dialog', { name: 'Add a server' });
    await userEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(writes(sent)).toEqual([]);
  });

  it('impersonating: Add is off with the reason and sends nothing', async () => {
    const { open } = fakePopup();
    const sent = serveServers({}, { impersonating: true, fresh: true });
    const { baseElement } = renderServers(<Harness kind="cluster-node" />);
    const sheet = await screen.findByRole('dialog', { name: 'Add a cluster node' });
    await userEvent.type(q<HTMLInputElement>('#srv-add-id')!, 'n4');
    const add = await waitFor(() => {
      const b = within(sheet).getByRole('button', { name: 'Add node' });
      if (!b.hasAttribute('disabled')) throw new Error('not yet');
      return b;
    });
    expect(add.getAttribute('title')).toBe(READ_ONLY_REASON);
    fireEvent.click(add);
    expect(open).not.toHaveBeenCalled();
    expect(writes(sent)).toEqual([]);
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);
  });
});
