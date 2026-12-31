/**
 * Plan 7f Task 8: <HAMaintenance node v> (was web/ha.js maintHtml and
 * maint()): Maintenance on… or "until …" with Maintenance off, both with
 * the lock icon. Turning it on when it leaves fewer than 3 servers asks a
 * plain confirm() first, and its approve click opens the sign-in window;
 * otherwise the button's own click does. Then POST /api/ha/maintenance
 * with {node, on, confirm, ...proof}, the old toasts, a refusal in the
 * node's row, and the HA view read again. A confirm cancelled while the
 * sign-in window is open sends nothing (fail closed). Impersonating:
 * disabled with READ_ONLY_REASON, nothing sent.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { HAView } from '@portcullis/api';
import { READ_ONLY_REASON, cancelFreshAuth } from '@portcullis/ui';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { fakePopup } from '../../ssh/test-helpers';
import { HA_KEY } from '../../../lib/hub-settings/servers/queries';
import { HAMaintenance } from './ha-maintenance';
import { mockHA, renderServers, serveServers, writes } from './test-helpers';

beforeEach(() => {
  stubWide(true);
  // Now is the fixtures' day: short dates drop the year only in now's year,
  // so the real clock (2027 already in some zone) must not decide.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-22T12:00:00Z'));
});
afterEach(() => {
  cancelFreshAuth();
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const toastOf = (text: string) => screen.findByText(text, { selector: '[data-sonner-toast] [data-title]' });
const typeOf = (el: Element) => el.closest('[data-sonner-toast]')?.getAttribute('data-type');
const toasts = () => document.querySelectorAll('[data-sonner-toast]').length;
const settle = () => new Promise((r) => setTimeout(r, 50));

/** Each node's maintenance cell, as the Nodes card draws it. */
function Cells({ v }: { v: HAView }) {
  return (
    <main>
      {v.nodes.map((n) => (
        <div key={n.name} data-ha-node={n.name}>
          <HAMaintenance node={n} v={v} />
        </div>
      ))}
    </main>
  );
}

/** n2 is in maintenance: n1 on leaves n3 only (a confirm); n4 is an agent (none). */
const v = () => mockHA();
const btn = (node: string, which: 'on' | 'off') => q<HTMLButtonElement>(`[data-ha-node="${node}"] [data-ha-maint="${which}"]`)!;

describe('HAMaintenance', () => {
  it('on below 3 servers asks, then the sign-in window in the approve click', async () => {
    const { open, answer } = fakePopup();
    const sent = serveServers(
      {
        'POST /api/ha/maintenance': () =>
          json({ node: 'n1', on: true, until: '2026-12-22T15:00:00Z', storage: 'drained', postgres: 'switched over' }),
      },
      { runtime: 'kubernetes', fresh: true }
    );
    const { baseElement, client } = renderServers(<Cells v={v()} />);
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    await waitFor(() => expect(btn('n1', 'on')).not.toBeNull());
    const on = btn('n1', 'on');
    expect(on.textContent).toBe('Maintenance on…');
    expect(on.querySelector('svg.lucide-lock')).not.toBeNull();
    expect(btn('n2', 'off').querySelector('svg.lucide-lock')).not.toBeNull();
    expect(q('[data-ha-node="n2"]')!.textContent).toContain('until 22 Dec, 14:40');

    // The click asks first, and opens nothing.
    fireEvent.click(on);
    const dialog = await screen.findByRole('dialog', { name: 'Maintenance on n1?' });
    expect(open).not.toHaveBeenCalled();
    expect(dialog.textContent).toContain(
      'It leaves fewer than 3 servers working: one more failure meanwhile stops the cluster. n1 is drained and never fenced for at most 2 hours.'
    );
    expect(dialog.textContent).toContain('A fresh sign-in follows.');
    const go = dialog.querySelector<HTMLButtonElement>('[data-ha-maint-go]')!;
    expect(go.textContent).toBe('Maintenance on');
    expect(go.querySelector('svg.lucide-lock')).not.toBeNull();
    expect(go.className).toMatch(/danger/);
    // Cancel has the focus (the safe choice).
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Cancel'));
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);

    // Cancel: nothing.
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(open).not.toHaveBeenCalled();
    expect(writes(sent)).toEqual([]);

    // Approve: the window opens inside the click, then the request with confirm: true.
    fireEvent.click(btn('n1', 'on'));
    await screen.findByRole('dialog', { name: 'Maintenance on n1?' });
    fireEvent.click(q('[data-ha-maint-go]')!);
    expect(open).toHaveBeenCalledTimes(1);
    expect(writes(sent)).toEqual([]);
    await answer('c1');
    await waitFor(() => expect(writes(sent)).toHaveLength(1));
    const w = writes(sent)[0]!;
    expect([w.method, w.path]).toEqual(['POST', '/api/ha/maintenance']);
    expect(w.body).toEqual({
      node: 'n1',
      on: true,
      confirm: true,
      code: 'c1',
      code_verifier: expect.any(String),
      nonce: expect.any(String),
    });
    const t = await toastOf('n1: maintenance on until 22 Dec, 16:00 (storage: drained)');
    expect(typeOf(t)).toBe('success');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(invalidate).toHaveBeenCalledWith({ queryKey: HA_KEY });
  });

  it('a confirm cancelled while the sign-in window is open sends nothing', async () => {
    const { open, answer } = fakePopup();
    const sent = serveServers(
      { 'POST /api/ha/maintenance': () => json({ node: 'n1', on: true, until: '' }) },
      { runtime: 'kubernetes', fresh: true }
    );
    renderServers(<Cells v={v()} />);
    await waitFor(() => expect(btn('n1', 'on')).not.toBeNull());

    async function approveThenCancel() {
      fireEvent.click(btn('n1', 'on'));
      const dialog = await screen.findByRole('dialog', { name: 'Maintenance on n1?' });
      const before = open.mock.calls.length;
      fireEvent.click(dialog.querySelector('[data-ha-maint-go]')!);
      expect(open.mock.calls.length).toBe(before + 1);
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    }

    // The proof arrives after the Cancel: dropped.
    await approveThenCancel();
    await answer('late');
    await settle();
    expect(writes(sent)).toEqual([]);
    expect(toasts()).toBe(0);
    expect(q('[data-ha-maint-refusal]')).toBeNull();

    // The sign-in given up after the Cancel: nothing shown.
    await approveThenCancel();
    cancelFreshAuth();
    await settle();
    expect(writes(sent)).toEqual([]);
    expect(toasts()).toBe(0);
    expect(q('[data-ha-maint-refusal]')).toBeNull();
  });

  it('off and plain on open the sign-in window in the click; a refusal stays in the row', async () => {
    const { open, answer } = fakePopup();
    let refuse = false;
    const sent = serveServers(
      {
        'POST /api/ha/maintenance': (req) =>
          refuse
            ? json({ error: 'n3 is not <b>Ready</b>: maintenance would stop the cluster' }, 409)
            : req
                .clone()
                .json()
                .then((b: { node: string; on: boolean }) =>
                  json(b.on ? { node: b.node, on: true, until: '2026-12-22T15:00:00Z' } : { node: b.node, on: false })
                ),
      },
      { runtime: 'kubernetes', fresh: true }
    );
    // Four ready servers, none in maintenance: no confirm.
    const four = mockHA();
    four.nodes = four.nodes.map((n) => ({ ...n, role: 'server', ready: true, maintenance: undefined }));
    four.nodes[1] = { ...four.nodes[1]!, maintenance: { since: 's', until: '2026-12-22T13:40:00Z' } };
    four.nodes.push({ ...four.nodes[0]!, name: 'n5' });
    const { client } = renderServers(<Cells v={four} />);
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    await waitFor(() => expect(btn('n2', 'off')).not.toBeNull());

    // Off: the window opens inside the button's own click.
    fireEvent.click(btn('n2', 'off'));
    expect(open).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(writes(sent)).toEqual([]);
    await answer('c-off');
    await waitFor(() => expect(writes(sent)).toHaveLength(1));
    expect(writes(sent)[0]!.body).toMatchObject({ node: 'n2', on: false, confirm: false, code: 'c-off' });
    expect(typeOf(await toastOf('n2: maintenance off'))).toBe('success');
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: HA_KEY }));

    // Plain on (n5 leaves n1, n3, n4 working): no confirm, the window in the click.
    fireEvent.click(btn('n5', 'on'));
    expect(open).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('dialog')).toBeNull();
    await answer('c-on');
    await waitFor(() => expect(writes(sent)).toHaveLength(2));
    expect(writes(sent)[1]!.body).toMatchObject({ node: 'n5', on: true, confirm: false, code: 'c-on' });
    await toastOf('n5: maintenance on until 22 Dec, 16:00');

    // A refusal: in the node's row, literal, no toast.
    refuse = true;
    const before = toasts();
    fireEvent.click(btn('n3', 'on'));
    await answer('c-r');
    const r = await waitFor(() => {
      const el = q('[data-ha-node="n3"] [data-ha-maint-refusal]');
      if (!el) throw new Error('no refusal yet');
      return el;
    });
    expect(r.textContent).toBe('n3 is not <b>Ready</b>: maintenance would stop the cluster');
    expect(r.querySelector('b')).toBeNull();
    expect(r.getAttribute('role')).toBe('alert');
    expect(q('[data-ha-node="n1"] [data-ha-maint-refusal]')).toBeNull();
    await settle();
    expect(toasts()).toBe(before);
    expect(writes(sent)).toHaveLength(3);

    // A sign-in closed without a proof: nothing sent, nothing in the row.
    fireEvent.click(btn('n4', 'on'));
    cancelFreshAuth();
    await settle();
    expect(writes(sent)).toHaveLength(3);
    expect(q('[data-ha-node="n4"] [data-ha-maint-refusal]')).toBeNull();
  });

  it('impersonating: disabled with the reason, nothing sent; HA off: nothing', async () => {
    const { open } = fakePopup();
    const sent = serveServers({}, { runtime: 'kubernetes', fresh: true, impersonating: true });
    const { baseElement } = renderServers(<Cells v={v()} />);
    await waitFor(() => expect(btn('n1', 'on').disabled).toBe(true));
    expect(btn('n2', 'off').disabled).toBe(true);
    expect(q('[data-ha-node="n1"]')!.textContent).toContain(READ_ONLY_REASON);
    fireEvent.click(btn('n1', 'on'));
    fireEvent.click(btn('n2', 'off'));
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(open).not.toHaveBeenCalled();
    expect(writes(sent)).toEqual([]);
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);
    cleanup();

    serveServers({}, { runtime: 'kubernetes' });
    renderServers(<Cells v={mockHA({ enabled: false })} />);
    await settle();
    expect(q('[data-ha-maint]')).toBeNull();
    expect(q('[data-ha-node="n1"]')!.textContent).toBe('—');
  });
});
