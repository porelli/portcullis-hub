/**
 * Plan 7f Task 7: revokeServer / removeServer (was web/servers.js's
 * inline typed rows: showConfirm, confirmHtml, goConfirm and
 * runListAction; the servers half of TestServersConfirmOpensPopupFromClick):
 * a typedConfirm dialog with the old hooks on its parts, the typed id,
 * then the sign-in window opened inside the approve click, then the
 * request with {confirm, ...proof}; the old toasts; a worker with
 * instances can't be removed (Close only, nothing sent).
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { useQueryClient } from '@tanstack/react-query';
import type { ServersPage } from '@portcullis/api';
import { cancelFreshAuth } from '@portcullis/ui';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { fakePopup } from '../../ssh/test-helpers';
import { useFreshThen } from '../../../lib/access/fresh';
import { REMOVE_REFUSED, removeText, revokeText } from '../../../lib/hub-settings/servers/model';
import { SERVERS_KEY } from '../../../lib/hub-settings/servers/queries';
import { mockNodes, mockServers, page, renderServers, server, serveServers, writes } from './test-helpers';
import { removeServer, revokeServer, type LostRevoke } from './revoke-remove';

beforeEach(() => stubWide(true));
afterEach(() => {
  cancelFreshAuth();
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** The section's side: a button per server and action, as the ⋯ menu's callbacks. */
function Harness({ pg, onLost }: { pg: ServersPage; onLost?: (l: LostRevoke) => void }) {
  const freshThen = useFreshThen();
  const qc = useQueryClient();
  return (
    <main>
      {pg.servers.map((s) => (
        <React.Fragment key={s.id}>
          <button type="button" onClick={() => void revokeServer(s, pg, freshThen, { qc, onLost })}>
            revoke {s.id}
          </button>
          <button type="button" onClick={() => void removeServer(s, pg, freshThen, { qc, onLost })}>
            remove {s.id}
          </button>
        </React.Fragment>
      ))}
    </main>
  );
}

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const toastOf = (text: string) => screen.findByText(text, { selector: '[data-sonner-toast] [data-title]' });
const typeOf = (el: Element) => el.closest('[data-sonner-toast]')?.getAttribute('data-type');

describe('revokeServer / removeServer', () => {
  it('typed id, then the sign-in window in the approve click, then the request', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockImplementation(() => true);
    const promptSpy = vi.spyOn(window, 'prompt').mockImplementation(() => 'nas');
    const { open, answer } = fakePopup();
    const nas = server('nas', 'NAS <b>');
    const pg = page([server('primary', 'Primary'), nas]);
    const sent = serveServers(
      { 'POST /api/servers/nas/revoke': () => json({ status: 'revoked', server: 'nas' }) },
      { fresh: true, page: pg }
    );
    const { baseElement, client } = renderServers(<Harness pg={pg} />);
    const invalidate = vi.spyOn(client, 'invalidateQueries');

    await userEvent.click(await screen.findByRole('button', { name: 'revoke nas' }));
    const dialog = await screen.findByRole('dialog', { name: 'Revoke NAS <b> (nas)?' });
    // The old row's hooks, on the dialog's parts.
    expect(dialog.getAttribute('data-srv-confirm')).toBe('revoke');
    const body = dialog.querySelector('[data-srv-expect]')!;
    expect(body.getAttribute('data-srv-expect')).toBe('nas');
    // The old showConfirm line: the revoke text (server text as text), then the typed id.
    expect(body.textContent).toContain(revokeText(pg, nas));
    expect(dialog.querySelector('b')).toBeNull();
    const typed = q<HTMLInputElement>('[data-srv-typed]')!;
    expect(dialog.contains(typed)).toBe(true);
    expect(within(dialog).getByLabelText('Type nas to confirm')).toBe(typed);
    expect(typed.getAttribute('autocomplete')).toBe('off');
    expect(dialog.textContent).toContain('A fresh sign-in follows.');
    const go = dialog.querySelector<HTMLButtonElement>('[data-srv-go]')!;
    expect(go.textContent).toBe('Revoke');
    expect(go.querySelector('svg.lucide-lock')).not.toBeNull();
    expect(go.className).toMatch(/danger/);
    expect(go.disabled).toBe(true);
    const cancel = dialog.querySelector<HTMLButtonElement>('[data-srv-cancel]')!;
    expect(cancel.textContent).toBe('Cancel');
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);

    // Cancel sends nothing and opens nothing.
    await userEvent.click(cancel);
    await waitFor(() => expect(q('[data-srv-confirm]')).toBeNull());
    expect(writes(sent)).toEqual([]);
    expect(open).not.toHaveBeenCalled();

    // A mismatch keeps Revoke off; the id (trimmed, as the old typedOf) turns it on.
    await userEvent.click(screen.getByRole('button', { name: 'revoke nas' }));
    await screen.findByRole('dialog', { name: 'Revoke NAS <b> (nas)?' });
    const typed2 = q<HTMLInputElement>('[data-srv-typed]')!;
    await userEvent.type(typed2, 'na');
    expect(q<HTMLButtonElement>('[data-srv-go]')!.disabled).toBe(true);
    await userEvent.type(typed2, 's ');
    expect(q<HTMLButtonElement>('[data-srv-go]')!.disabled).toBe(false);

    // The approve click opens the sign-in window before it returns, and nothing is sent yet.
    fireEvent.click(q('[data-srv-go]')!);
    expect(open).toHaveBeenCalledTimes(1);
    expect(writes(sent)).toEqual([]);
    await answer('c');
    await waitFor(() => expect(writes(sent)).toHaveLength(1));
    const w = writes(sent)[0]!;
    expect([w.method, w.path]).toEqual(['POST', '/api/servers/nas/revoke']);
    expect(Object.keys(w.body!).sort()).toEqual(['code', 'code_verifier', 'confirm', 'nonce']);
    expect(w.body).toMatchObject({ confirm: 'nas', code: 'c' });
    const t = await toastOf('Revoked.');
    expect(typeOf(t)).toBe('success');
    await waitFor(() => expect(q('[data-srv-confirm]')).toBeNull());
    // Read again after the write.
    expect(invalidate).toHaveBeenCalledWith({ queryKey: SERVERS_KEY });
    // Never the browser's own dialogs.
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(promptSpy).not.toHaveBeenCalled();
  });

  it('node texts and toasts, parked warning', async () => {
    const { open, answer } = fakePopup();
    const nodes = page(mockNodes(), { add_kind: 'cluster-node' });
    let refuse: 'bad-gateway' | 'conflict' | false = 'bad-gateway';
    const sent = serveServers(
      {
        'POST /api/servers/n3/revoke': () =>
          json({ status: 'revoked', server: 'n3', parked: true, warning: 'Its etcd member stays until 2 servers answer.' }),
        'DELETE /api/servers/n4': () =>
          refuse === 'bad-gateway'
            ? new Response('Bad Gateway\n', { status: 502, headers: { 'Content-Type': 'text/plain' } })
            : refuse
              ? json({ error: 'refused: the etcd quorum would drop below its minimum' }, 409)
              : json({ status: 'removing', server: 'n4', op_id: 'o1', op: 'node_remove', poll: '/api/servers/n4/op?op_id=o1' }, 202),
      },
      { fresh: true, runtime: 'kubernetes', page: nodes }
    );
    const onLost = vi.fn();
    const { baseElement } = renderServers(<Harness pg={nodes} onLost={onLost} />);

    // Revoke a node: its own text; parked: the warning toast with the Hub's warning.
    await userEvent.click(await screen.findByRole('button', { name: 'revoke n3' }));
    const rv = await screen.findByRole('dialog', { name: 'Revoke Hetzner (n3)?' });
    expect(rv.querySelector('[data-srv-expect="n3"]')!.textContent).toContain(revokeText(nodes, nodes.servers[2]!));
    await userEvent.type(q('[data-srv-typed]')!, 'n3');
    fireEvent.click(q('[data-srv-go]')!);
    expect(open).toHaveBeenCalledTimes(1);
    await answer('c1');
    const parked = await toastOf('Revoked; waiting for quorum to remove its etcd member. Its etcd member stays until 2 servers answer.');
    expect(typeOf(parked)).toBe('warning');
    await waitFor(() => expect(q('[data-srv-confirm]')).toBeNull());

    // Remove a node: "Remove node …"; a 4xx refusal stays in the dialog with the typed id kept.
    await userEvent.click(screen.getByRole('button', { name: 'remove n4' }));
    const rm = await screen.findByRole('dialog', { name: 'Remove node Attic NUC (n4)?' });
    expect(rm.getAttribute('data-srv-confirm')).toBe('remove');
    expect(rm.querySelector('[data-srv-expect="n4"]')!.textContent).toContain(removeText(nodes, nodes.servers[3]!));
    expect(rm.textContent).toContain('A fresh sign-in follows.');
    const go = rm.querySelector<HTMLButtonElement>('[data-srv-go]')!;
    expect(go.textContent).toBe('Remove');
    expect(go.querySelector('svg.lucide-lock')).not.toBeNull();
    await userEvent.type(q('[data-srv-typed]')!, 'n4');
    fireEvent.click(go);
    expect(open).toHaveBeenCalledTimes(2);
    await answer('c2');
    // A remove's 5xx is not a lost answer: a refusal in the dialog, the typed id kept, no watch.
    await within(rm).findByRole('alert');
    expect(q<HTMLInputElement>('[data-srv-typed]')!.value).toBe('n4');
    expect(screen.getByRole('dialog', { name: 'Remove node Attic NUC (n4)?' })).toBe(rm);
    expect(onLost).not.toHaveBeenCalled();
    expect(q('[data-srv-lost]')).toBeNull();

    // Again (a new sign-in): a 409, its text in the dialog.
    refuse = 'conflict';
    fireEvent.click(q('[data-srv-go]')!);
    expect(open).toHaveBeenCalledTimes(3);
    await answer('c2b');
    await waitFor(() =>
      expect(within(rm).getByRole('alert').textContent).toContain('refused: the etcd quorum would drop below its minimum')
    );
    expect(q<HTMLInputElement>('[data-srv-typed]')!.value).toBe('n4');
    expect(screen.getByRole('dialog', { name: 'Remove node Attic NUC (n4)?' })).toBe(rm);
    expect(onLost).not.toHaveBeenCalled();
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);

    // Again: removing, followed on the node's row.
    refuse = false;
    fireEvent.click(q('[data-srv-go]')!);
    expect(open).toHaveBeenCalledTimes(4);
    await answer('c3');
    expect(typeOf(await toastOf("Removing: follow it on the node's row."))).toBe('success');
    await waitFor(() => expect(q('[data-srv-confirm]')).toBeNull());
    const del = writes(sent).filter((s) => s.method === 'DELETE');
    expect(del).toHaveLength(3);
    expect(del[2]!.path).toBe('/api/servers/n4');
    expect(del[2]!.body).toMatchObject({ confirm: 'n4', code: 'c3' });
    expect(writes(sent).filter((s) => s.method === 'POST')).toHaveLength(1);
    cleanup();
    vi.restoreAllMocks();

    // A worker without instances: "Remove <name> (<id>)?", the worker text, "Removed.".
    const p2 = fakePopup();
    const srv = page(mockServers());
    const sent2 = serveServers({ 'DELETE /api/servers/lab': () => json({ status: 'removed', server: 'lab' }) }, { fresh: true, page: srv });
    renderServers(<Harness pg={srv} />);
    await userEvent.click(await screen.findByRole('button', { name: 'remove lab' }));
    const lab = await screen.findByRole('dialog', { name: 'Remove Lab box (lab)?' });
    expect(lab.textContent).toContain(removeText(srv, srv.servers[3]!));
    await userEvent.type(q('[data-srv-typed]')!, 'lab');
    fireEvent.click(q('[data-srv-go]')!);
    expect(p2.open).toHaveBeenCalledTimes(1);
    await p2.answer('c4');
    expect(typeOf(await toastOf('Removed.'))).toBe('success');
    expect(writes(sent2).map((s) => [s.method, s.path, s.body?.confirm])).toEqual([['DELETE', '/api/servers/lab', 'lab']]);
  });

  it('cancel while the sign-in window is open fails closed: a late proof sends nothing, a closed window says nothing', async () => {
    const { open, answer } = fakePopup();
    const srv = page(mockServers());
    const sent = serveServers(
      {
        'POST /api/servers/nas-garage/revoke': () => json({ status: 'revoked', server: 'nas-garage' }),
        'DELETE /api/servers/lab': () => json({ status: 'removed', server: 'lab' }),
      },
      { fresh: true, page: srv }
    );
    renderServers(<Harness pg={srv} />);
    const toasts = () => document.querySelectorAll('[data-sonner-toast]').length;
    const settle = () => new Promise((r) => setTimeout(r, 50));

    /** Opens action on id, types it, approves (the window opens) and cancels while it's open. */
    async function approveThenCancel(action: 'revoke' | 'remove', id: string) {
      await userEvent.click(await screen.findByRole('button', { name: `${action} ${id}` }));
      const dialog = await waitFor(() => {
        const d = q(`[data-srv-confirm="${action}"]`);
        if (!d) throw new Error('no dialog yet');
        return d;
      });
      await userEvent.type(q('[data-srv-typed]')!, id);
      const before = open.mock.calls.length;
      fireEvent.click(q('[data-srv-go]')!);
      expect(open.mock.calls.length).toBe(before + 1);
      // Cancel stays live while the sign-in is waited on.
      fireEvent.click(dialog.querySelector('[data-srv-cancel]')!);
      await waitFor(() => expect(q('[data-srv-confirm]')).toBeNull());
    }

    // Revoke: cancelled, then the proof arrives: dropped, no POST, no toast.
    await approveThenCancel('revoke', 'nas-garage');
    await answer('late-1');
    await settle();
    expect(writes(sent)).toEqual([]);
    expect(toasts()).toBe(0);

    // Remove: the same, no DELETE.
    await approveThenCancel('remove', 'lab');
    await answer('late-2');
    await settle();
    expect(writes(sent)).toEqual([]);
    expect(toasts()).toBe(0);

    // Cancelled, then the sign-in given up (cancelled, message ''): no "Failed" toast.
    await approveThenCancel('revoke', 'nas-garage');
    cancelFreshAuth();
    await settle();
    expect(toasts()).toBe(0);

    // Cancelled, then the sign-in window closed by hand: nothing shown either.
    await approveThenCancel('remove', 'lab');
    (open.mock.results[open.mock.results.length - 1]!.value as { close: () => void }).close();
    await new Promise((r) => setTimeout(r, 2000));
    expect(toasts()).toBe(0);
    expect(writes(sent)).toEqual([]);
  }, 10000);

  it('remove refused with instances: Close only', async () => {
    const { open } = fakePopup();
    const srv = page(mockServers());
    const sent = serveServers({}, { fresh: true, page: srv });
    const { baseElement } = renderServers(<Harness pg={srv} />);
    await userEvent.click(await screen.findByRole('button', { name: 'remove attic-pi' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove Attic Pi (attic-pi)?' });
    expect(dialog.getAttribute('data-srv-confirm')).toBe('remove');
    expect(within(dialog).getByRole('alert').textContent).toBe(REMOVE_REFUSED);
    // Nothing can be typed or sent: only Close.
    expect(dialog.querySelector('[data-srv-typed]')).toBeNull();
    expect(dialog.querySelector('[data-srv-go]')).toBeNull();
    const buttons = within(dialog)
      .getAllByRole('button')
      .map((b) => b.textContent);
    expect(buttons.filter((t) => t !== 'Close')).toEqual([]);
    expect(within(dialog).getAllByRole('button', { name: 'Close' }).length).toBeGreaterThan(0);
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);
    await userEvent.click(dialog.querySelector('[data-srv-cancel]')!);
    await waitFor(() => expect(q('[data-srv-confirm]')).toBeNull());
    expect(writes(sent)).toEqual([]);
    expect(open).not.toHaveBeenCalled();
  });
});
