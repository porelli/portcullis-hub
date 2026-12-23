import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { AvailabilityView, InstanceView, RuntimeInfo } from '@portcullis/api';
import { AvailabilityTab } from './availability-tab';
import { InstancePage } from '../instance/instance-page';
import { instanceTabs } from '../../lib/instance/tabs';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { renderPage, servePage } from '../../test/instance-render';
import { FAMILY, pageInstances } from '../../test/fixtures/instance';
import { IMPERSONATING, json, makeSession } from '../../../../packages/ui/test/session-fixture';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/apps/instance',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ROUTE = `/api/instances/${FAMILY}/availability`;
const inst = pageInstances.find((i) => i.id === FAMILY) as InstanceView;
const kube = { runtime: 'kubernetes' } as RuntimeInfo;

const view = (o: Partial<AvailabilityView> = {}): AvailabilityView => ({
  priority: 'high',
  runs_on: { mode: 'only', nodes: ['pc-node1', 'pi-small'] },
  nodes: [
    { name: 'pc-node1', class: 'home', site: 'garage', small: false },
    { name: 'pc-node2', class: 'home', site: 'attic', small: false },
    { name: 'pi-small', class: 'small', site: 'garage', small: true },
  ],
  n_minus_1: [
    { node: 'pc-node1', level: 'green', unplaced: [], evicted: [] },
    { node: 'pc-node2', level: 'yellow', unplaced: ['immich'], evicted: ['jellyfin'] },
    { node: 'pi-small', level: 'red', unplaced: ['<b>vault-0</b>'], evicted: [] },
  ],
  ...o,
});

const refusal = {
  error: 'raising nextcloud-family to Critical would leave no room if pc-node2 fails.',
  n_minus_1: [
    { node: 'pc-node1', level: 'green', unplaced: [], evicted: [] },
    { node: 'pc-node2', level: 'red', unplaced: ['nextcloud-family', 'immich'], evicted: [] },
  ],
};

const q = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const find = (sel: string) =>
  waitFor(() => {
    const el = q(sel);
    if (!el) throw new Error('no ' + sel);
    return el;
  });
const puts = (sent: { method: string; path: string; body: unknown }[]) =>
  sent.filter((s) => s.method === 'PUT' && s.path === ROUTE).map((s) => JSON.stringify(s.body));

function serve(o: { get?: () => Response; put?: (n: number) => Response; session?: ReturnType<typeof makeSession> } = {}) {
  let n = 0;
  return servePage({
    runtime: kube,
    session: o.session,
    routes: {
      [`GET ${ROUTE}`]: o.get ?? (() => json(view())),
      [`PUT ${ROUTE}`]: (req) => (o.put ? o.put(n++) : req.clone().json().then((b) => json(view(b as Partial<AvailabilityView>)))),
    },
  });
}

describe('<AvailabilityTab>', () => {
  it('tab renders priority, runs on, nodes and N−1', async () => {
    const user = userEvent.setup();
    const sent = serve();
    const { container } = renderPage(<AvailabilityTab inst={inst} />);
    await find('[data-avail-tab]');
    const sel = q<HTMLSelectElement>('#avail-priority')!;
    expect(sel).toHaveAttribute('data-avail-priority');
    expect(sel.value).toBe('high');
    expect(sel.selectedOptions[0]!.textContent).toBe('High — keeps running before Normal and Low');
    expect(screen.getByText(/Raising it to Critical or High first checks/)).toBeInTheDocument();

    const modes = [...document.querySelectorAll<HTMLInputElement>('[data-avail-mode]')];
    expect(modes.map((m) => m.value)).toEqual(['anywhere', 'prefer', 'only']);
    expect(modes[2]).toBeChecked();
    // Only these nodes: the small node can be picked.
    const box = (name: string) => q<HTMLInputElement>(`[data-avail-node][value="${name}"]`)!;
    expect(q('[data-avail-nodes]')).not.toBeNull();
    expect(box('pi-small')).toBeChecked();
    expect(box('pi-small')).toBeEnabled();
    expect(q('[data-avail-prefer]')).toBeNull();

    // Prefer: the kinds, a class and a site; some nodes lists the nodes, the small one off with its words.
    await user.click(modes[1]!);
    const prefer = await find('[data-avail-prefer]');
    const kinds = [...prefer.querySelectorAll<HTMLInputElement>('[data-avail-prefer-kind]')];
    expect(kinds.map((k) => k.value)).toEqual(['class', 'site', 'nodes']);
    expect(q<HTMLSelectElement>('[data-avail-class]')!.value).toBe('home');
    expect([...q<HTMLSelectElement>('[data-avail-site]')!.options].map((o) => o.value)).toEqual(['attic', 'garage']);
    await user.click(kinds[2]!);
    expect(box('pi-small')).toBeDisabled();
    expect(box('pi-small')).not.toBeChecked();
    expect(box('pi-small').closest('label')!.textContent).toContain('small: only with “Only these nodes”');

    // N−1: each row says its level in words; server text stays text.
    const n1 = q('[data-avail-n1]')!;
    const rows = [...n1.querySelectorAll('[data-n1-level]')];
    expect(rows.map((r) => r.getAttribute('data-n1-level'))).toEqual(['fits', 'tight', 'doesnt_fit']);
    expect(rows[0]!.textContent).toBe('fitsIf pc-node1 fails: everything keeps running');
    expect(rows[1]!.textContent).toContain('immich, jellyfin (pushed off)');
    expect(rows[2]!.textContent).toContain("doesn't fit");
    expect(rows[2]!.textContent).toContain('<b>vault-0</b>');
    expect(q('[data-avail-n1-error]')).toBeNull();

    // Save: the body, the restart note and the status.
    await user.click(box('pc-node2'));
    expect(screen.getByText('An enabled instance restarts to apply the change.')).toBeInTheDocument();
    await user.click(q('[data-avail-act="save"]')!);
    await waitFor(() => expect(q('[data-avail-status]')!.textContent).toBe('Saved.'));
    expect(puts(sent)).toEqual(['{"priority":"high","runs_on":{"mode":"prefer","nodes":["pc-node1","pc-node2"]}}']);
    expect(q('[data-avail-error]')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('refused raise asks inline; Raise anyway resends with force', async () => {
    const user = userEvent.setup();
    const sent = serve({
      get: () => json(view({ runs_on: { mode: 'anywhere' } })),
      put: (n) => (n === 0 ? json(refusal, 409) : json(view({ priority: 'critical', runs_on: { mode: 'anywhere' } }))),
    });
    const { container } = renderPage(<AvailabilityTab inst={inst} />);
    await find('[data-avail-tab]');
    await user.selectOptions(q<HTMLSelectElement>('#avail-priority')!, 'critical');
    await user.click(q('[data-avail-act="save"]')!);

    const box = await find('[data-avail-confirm]');
    // The server's sentence, the rows that don't fit, Raise anyway red and Cancel focused first.
    expect(within(box).getByRole('alert').textContent).toBe(refusal.error);
    const rows = [...box.querySelectorAll('[data-n1-level]')];
    expect(rows.map((r) => r.textContent)).toEqual(["doesn't fitIf pc-node2 fails: nextcloud-family, immich"]);
    const cancel = box.querySelector<HTMLElement>('[data-avail-act="cancel"]')!;
    const go = box.querySelector<HTMLElement>('[data-avail-act="confirm"]')!;
    expect(go.textContent).toBe('Raise anyway');
    expect(go.className).toMatch(/danger/);
    expect(cancel.compareDocumentPosition(go) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await waitFor(() => expect(cancel).toHaveFocus());
    // The form is back to the saved choice; the status says nothing changed.
    expect(q<HTMLSelectElement>('#avail-priority')!.value).toBe('high');
    expect(q('[data-avail-status]')!.textContent).toBe('Not changed: still High.');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // Edited while the confirm is open: Raise anyway still sends the refused body.
    await user.selectOptions(q<HTMLSelectElement>('#avail-priority')!, 'low');
    await user.click(go);
    await waitFor(() => expect(q('[data-avail-status]')!.textContent).toBe('Saved.'));
    expect(puts(sent)).toEqual([
      '{"priority":"critical","runs_on":{"mode":"anywhere"}}',
      '{"priority":"critical","runs_on":{"mode":"anywhere"},"confirm_n_minus_1":true}',
    ]);
    expect(q('[data-avail-confirm]')).toBeNull();
    expect(q<HTMLSelectElement>('#avail-priority')!.value).toBe('critical');
  });

  it('Cancel closes the confirm and sends nothing', async () => {
    const user = userEvent.setup();
    const sent = serve({ get: () => json(view({ runs_on: { mode: 'anywhere' } })), put: () => json(refusal, 409) });
    renderPage(<AvailabilityTab inst={inst} />);
    await find('[data-avail-tab]');
    await user.selectOptions(q<HTMLSelectElement>('#avail-priority')!, 'critical');
    await user.click(q('[data-avail-act="save"]')!);
    await user.click((await find('[data-avail-act="cancel"]')) as HTMLElement);
    expect(q('[data-avail-confirm]')).toBeNull();
    expect(q('[data-avail-status]')!.textContent).toBe('Not changed: still High.');
    expect(puts(sent)).toHaveLength(1);
  });

  it('disabled node is not sent', async () => {
    const user = userEvent.setup();
    const sent = serve();
    renderPage(<AvailabilityTab inst={inst} />);
    await find('[data-avail-tab]');
    // pi-small is checked under Only; under Prefer → some nodes it is off and never sent.
    await user.click(q('[data-avail-mode][value="prefer"]')!);
    await user.click((await find('[data-avail-prefer-kind][value="nodes"]')) as HTMLElement);
    await user.click(q('[data-avail-act="save"]')!);
    await waitFor(() => expect(puts(sent)).toHaveLength(1));
    expect(puts(sent)[0]).toBe('{"priority":"high","runs_on":{"mode":"prefer","nodes":["pc-node1"]}}');
  });

  it('N−1 unavailable says why; Save still works', async () => {
    const user = userEvent.setup();
    const unknown = view({
      priority: 'normal',
      runs_on: { mode: 'anywhere' },
      n_minus_1: ['pc-node1', 'pc-node2', 'pi-small'].map((node) => ({ node, level: 'unknown' as const, unplaced: [], evicted: [] })),
    });
    const sent = serve({ get: () => json(unknown), put: () => json({ ...unknown, priority: 'low' }) });
    const { container } = renderPage(<AvailabilityTab inst={inst} />);
    const why = await find('[data-avail-n1-error]');
    expect(why.textContent).toMatch(/can't judge the cluster right now/);
    // No false "fits": every row says unknown.
    const n1 = q('[data-avail-n1]')!;
    expect(n1.textContent).not.toMatch(/fits|keeps running/);
    expect([...n1.querySelectorAll('[data-n1-level]')].map((r) => r.getAttribute('data-n1-level'))).toEqual([
      'unknown',
      'unknown',
      'unknown',
    ]);
    await user.selectOptions(q<HTMLSelectElement>('#avail-priority')!, 'low');
    await user.click(q('[data-avail-act="save"]')!);
    await waitFor(() => expect(q('[data-avail-status]')!.textContent).toBe('Saved.'));
    expect(puts(sent)).toEqual(['{"priority":"low","runs_on":{"mode":"anywhere"}}']);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('a single node says the check can’t run', async () => {
    serve({ get: () => json(view({ nodes: [view().nodes[0]!], runs_on: { mode: 'anywhere' }, n_minus_1: [{ node: 'pc-node1', level: 'red', unplaced: ['x'], evicted: [] }] })) });
    renderPage(<AvailabilityTab inst={inst} />);
    expect((await find('[data-avail-n1-error]')).textContent).toMatch(/single node/);
  });

  it('the cluster unreachable: the read error in words, with Retry', async () => {
    const user = userEvent.setup();
    let fail = true;
    serve({ get: () => (fail ? json({ error: 'nodeadm: the cluster is unreachable' }, 502) : json(view())) });
    renderPage(<AvailabilityTab inst={inst} />);
    const err = await find('[data-avail-error]');
    expect(err).toHaveAttribute('role', 'alert');
    expect(err.textContent).toContain('nodeadm: the cluster is unreachable');
    expect(q('[data-avail-n1]')).toBeNull();
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await find('[data-avail-tab]');
  });

  it('a plain error shows inline, no confirm', async () => {
    const user = userEvent.setup();
    serve({ put: () => json({ error: 'runs_on: prefer takes exactly one of class, site or nodes' }, 400) });
    renderPage(<AvailabilityTab inst={inst} />);
    await find('[data-avail-tab]');
    await user.click(q('[data-avail-act="save"]')!);
    const err = await find('[data-avail-error]');
    expect(err).toHaveAttribute('role', 'alert');
    expect(err.textContent).toBe('runs_on: prefer takes exactly one of class, site or nodes');
    expect(q('[data-avail-confirm]')).toBeNull();
  });

  it('impersonating: Save is off with the reason; the view still reads', async () => {
    serve({ session: makeSession({ impersonation: IMPERSONATING }) });
    renderPage(<AvailabilityTab inst={inst} />);
    await find('[data-avail-n1]');
    expect(q('[data-avail-act="save"]')).toBeDisabled();
    expect(screen.getAllByText('Read-only while impersonating').length).toBeGreaterThan(0);
  });

  it('only shown on Kubernetes', async () => {
    expect(instanceTabs(inst, undefined, kube)).toContain('availability');
    expect(instanceTabs(inst, undefined, { runtime: 'docker' } as RuntimeInfo)).not.toContain('availability');
    serve();
    renderPage(<InstancePage id={FAMILY} tab="availability" />);
    const pane = await find('[data-ipane="availability"]');
    await waitFor(() => expect(pane.querySelector('[data-avail-tab]')).not.toBeNull());
  });
});
