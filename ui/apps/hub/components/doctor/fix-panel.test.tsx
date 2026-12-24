import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { DoctorFinding, OpRecord } from '@portcullis/api';
import DoctorRoute from '../../app/doctor/page';
import { AXE_RULES } from '../../test/test-render';
import { renderPage } from '../../test/instance-render';
import { json } from '../../../../packages/ui/test/session-fixture';
import {
  ALL,
  NOW,
  REAPPLY_PLAN,
  REBIND_ACCEPTED,
  REBIND_PLAN,
  diskFull,
  folderDrift,
  hostNet,
  rebindDone,
  rebindRunning,
  report,
  serveDoctor,
} from './test-fixtures';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/doctor',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const root = () => document.querySelector<HTMLElement>('#doctor-root')!;
const card = (fp: string) => root().querySelector<HTMLElement>(`[data-dr-fp="${fp}"]`)!;
const panelOf = (fp: string) => card(fp).querySelector<HTMLElement>('[data-dr-panel]')!;
const loaded = () => waitFor(() => expect(root().querySelector('[data-dr-last]')).toBeTruthy());
const POLL = { timeout: 4000 };

interface Sent {
  key: string;
  body: unknown;
}

/** serveDoctor with the fix routes; every write is logged with its JSON body. */
function serve(o: {
  findings?: () => DoctorFinding[];
  preview?: (body: unknown, n: number) => Response | Promise<Response>;
  apply?: (body: unknown) => Response;
  record?: (n: number) => OpRecord;
}) {
  const sent: Sent[] = [];
  let reads = 0;
  let previews = 0;
  let records = 0;
  const log = async (req: Request) => {
    const text = await req.text();
    const body = text ? JSON.parse(text) : undefined;
    sent.push({ key: `${req.method} ${new URL(req.url).pathname}${new URL(req.url).search}`, body });
    return body;
  };
  serveDoctor(report(), {
    'GET /api/doctor': () => {
      reads++;
      return json(report(o.findings ? o.findings() : ALL));
    },
    'POST /api/doctor/findings/fp-hostnet/preview': async (req) => o.preview!(await log(req), previews++),
    'POST /api/doctor/findings/fp-drift/preview': async (req) => o.preview!(await log(req), previews++),
    'POST /api/doctor/findings/fp-hostnet/apply': async (req) => o.apply!(await log(req)),
    'GET /api/instances/immich/op': async (req) => {
      await log(req);
      return json(o.record!(records++));
    },
  });
  return { sent, reads: () => reads };
}

/** Rebind… open, the address typed and previewed. */
async function previewRebind(address = '192.168.1.10') {
  await userEvent.click(card('fp-hostnet').querySelector<HTMLElement>('[data-dr-fix="rebind_port"]')!);
  const input = panelOf('fp-hostnet').querySelector<HTMLInputElement>('[data-dr-param="address"]')!;
  await userEvent.type(input, address);
  await userEvent.click(panelOf('fp-hostnet').querySelector<HTMLElement>('[data-dr-preview]')!);
  await waitFor(() => expect(panelOf('fp-hostnet').querySelector('[data-dr-lines]')).toBeTruthy());
  return input;
}

const apply = () => panelOf('fp-hostnet').querySelector<HTMLButtonElement>('[data-dr-apply]')!;

describe('<FixPanel>', () => {
  it('params, preview lines and downtime; Apply off until previewed and after an edit', async () => {
    // Previews 0 and 2 are held until released.
    const held: (() => void)[] = [];
    const s = serve({
      preview: (_b, n) =>
        n === 0 || n === 2
          ? new Promise<Response>((res) => held.push(() => res(json(REBIND_PLAN))))
          : json(REBIND_PLAN),
    });
    const release = () => held.shift()!();
    const { container } = renderPage(<DoctorRoute />);
    await loaded();
    await userEvent.click(card('fp-hostnet').querySelector<HTMLElement>('[data-dr-fix="rebind_port"]')!);
    const p = panelOf('fp-hostnet');
    expect(p.dataset.drOpen).toBe('rebind_port');
    const fx = p.querySelector<HTMLElement>('[data-dr-fixkind]')!;
    expect(fx.dataset.drFixkind).toBe('rebind_port');
    // The title is the label without "…".
    expect(within(fx).getByRole('heading', { name: 'Rebind' })).toBeTruthy();
    // One input per param, with its label, placeholder and hint.
    const input = within(fx).getByLabelText('LAN address to bind to') as HTMLInputElement;
    expect(input.dataset.drParam).toBe('address');
    expect(input.placeholder).toBe('192.168.1.10');
    expect(input).toHaveAccessibleDescription("An address in this server's Local networks: 192.168.1.0/24");
    // With params: no preview on open; Preview is a button; Apply is off.
    expect(fx.querySelector('[data-dr-preview]')).toHaveTextContent('Preview');
    expect(fx.querySelector('[data-dr-plan]')).toBeEmptyDOMElement();
    expect(fx.querySelector('[data-dr-op]')).toBeTruthy();
    expect(apply()).toBeDisabled();
    expect(apply().className).toContain('bg-accent');
    expect(fx.querySelector('[data-dr-cancel]')).toHaveTextContent('Cancel');
    expect(s.sent).toEqual([]);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // Preview: "Loading the preview…", then the lines, the warning and the downtime.
    await userEvent.type(input, '192.168.1.10');
    await userEvent.click(fx.querySelector<HTMLElement>('[data-dr-preview]')!);
    await waitFor(() => expect(fx.querySelector('[data-dr-plan]')).toHaveTextContent('Loading the preview…'));
    expect(apply()).toBeDisabled();
    await act(async () => release());
    await waitFor(() => expect(fx.querySelector('[data-dr-lines]')).toBeTruthy());
    expect(s.sent[0]).toEqual({
      key: 'POST /api/doctor/findings/fp-hostnet/preview',
      body: { params: { fix: 'rebind_port', address: '192.168.1.10' } },
    });
    const lines = [...fx.querySelectorAll('[data-dr-lines] li')];
    expect(lines.map((l) => l.textContent)).toEqual([
      "Bind Immich's port 2283 to 192.168.1.10 only (in its compose override).",
      'Switch immich-server from host networking to the bridge network with that one port.',
      'Record the change in the audit log; the finding goes away on the next run.',
    ]);
    expect(lines[0]!.querySelectorAll('code')).toHaveLength(2);
    // The plan's warnings go through mdNodes too.
    const warning = [...fx.querySelectorAll<HTMLElement>('[data-dr-plan] li')].find((l) =>
      l.textContent!.startsWith('Other apps')
    )!;
    expect(warning).toHaveTextContent('Other apps on this server keep network_mode: host.');
    expect(warning.querySelector('code')).toHaveTextContent('network_mode: host');
    const down = fx.querySelector<HTMLElement>('[data-dr-downtime]')!;
    expect(down).toHaveTextContent('Downtime: immich stopped for about 15 s, then started.');
    expect(down.querySelector('code')).toHaveTextContent('immich');
    expect(down.className).toContain('bg-warn/10');
    expect(fx.querySelector('[data-dr-plan]')).not.toHaveTextContent('The scan was partial');
    expect(apply()).toBeEnabled();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // An edit turns Apply off again; Enter previews.
    await userEvent.type(input, '1');
    expect(apply()).toBeDisabled();
    await userEvent.type(input, '{Backspace}{Enter}');
    await waitFor(() => expect(apply()).toBeEnabled());
    expect(s.sent).toHaveLength(2);
    // An edit while a preview is in flight: its reply (of the old address) lands, and is dropped.
    await userEvent.click(fx.querySelector<HTMLElement>('[data-dr-preview]')!);
    await waitFor(() => expect(fx.querySelector('[data-dr-plan]')).toHaveTextContent('Loading the preview…'));
    await userEvent.type(input, '0');
    expect(fx.querySelector('[data-dr-plan]')).not.toHaveTextContent('Loading the preview…');
    expect(s.sent).toHaveLength(3);
    // The reply has landed once its settle has read the report again.
    const r = s.reads();
    await act(async () => release());
    await waitFor(() => expect(s.reads()).toBeGreaterThan(r));
    expect(fx.querySelector('[data-dr-lines]')).toBeNull();
    expect(apply()).toBeDisabled();
    await userEvent.type(input, '{Backspace}');
    // Cancel closes it.
    await userEvent.click(fx.querySelector<HTMLElement>('[data-dr-cancel]')!);
    expect(panelOf('fp-hostnet').hasAttribute('data-dr-open')).toBe(false);
    cleanup();

    // Without params: it previews on open; the partial note; no downtime.
    const t = serve({ preview: () => json(REAPPLY_PLAN) });
    renderPage(<DoctorRoute />);
    await loaded();
    const fixes = card('fp-drift').querySelectorAll<HTMLElement>('[data-dr-fix]');
    await userEvent.click(fixes[0]!);
    const d = panelOf('fp-drift');
    expect(within(d).getByRole('heading', { name: 'Apply again' })).toBeTruthy();
    expect(d.querySelector('[data-dr-preview]')).toBeNull();
    expect(d.querySelector('[data-dr-param]')).toBeNull();
    await waitFor(() => expect(d.querySelector('[data-dr-lines]')).toBeTruthy());
    expect(t.sent).toEqual([
      { key: 'POST /api/doctor/findings/fp-drift/preview', body: { params: { fix: 'reapply_folder' } } },
    ]);
    expect(d.querySelector('[data-dr-lines] em')).toHaveTextContent('Family media');
    expect(d).toHaveTextContent('The scan was partial: the counts are at least these.');
    expect(d.querySelector('[data-dr-downtime]')).toBeNull();
    expect(d.querySelector('[data-dr-apply]')).toBeEnabled();
  });

  it('apply follows the poll URL with step progress, then Run the doctor again and Close', async () => {
    const s = serve({
      preview: () => json(REBIND_PLAN),
      apply: () => json(REBIND_ACCEPTED, 202),
      record: (n) => (n < 2 ? rebindRunning : rebindDone),
    });
    const { container } = renderPage(<DoctorRoute />);
    await loaded();
    const input = await previewRebind();
    await userEvent.click(apply());
    // The step progress, the inputs, Preview and Cancel off.
    const prog = await waitFor(() => {
      const el = panelOf('fp-hostnet').querySelector<HTMLElement>('[data-dr-op] [data-dr-progress]');
      expect(el).toHaveTextContent('Applying… 9 s · step 2 of 3: restarting immich');
      return el!;
    });
    expect(prog.getAttribute('role')).toBe('status');
    expect(input).toBeDisabled();
    expect(panelOf('fp-hostnet').querySelector('[data-dr-preview]')).toBeDisabled();
    expect(panelOf('fp-hostnet').querySelector('[data-dr-cancel]')).toBeDisabled();
    expect(apply()).toBeDisabled();
    expect(s.sent.find((x) => x.key.startsWith('POST /api/doctor/findings/fp-hostnet/apply'))!.body).toEqual({
      plan_hash: 'h-rebind',
      params: { fix: 'rebind_port', address: '192.168.1.10' },
    });
    // It follows the 202's poll URL.
    expect(s.sent.some((x) => x.key === 'GET /api/instances/immich/op?op_id=op1')).toBe(true);
    // The fix button and Mute… don't close a busy panel.
    await userEvent.click(card('fp-hostnet').querySelector<HTMLElement>('[data-dr-fix="rebind_port"]')!);
    await userEvent.click(card('fp-hostnet').querySelector<HTMLElement>('[data-dr-mute]')!);
    expect(panelOf('fp-hostnet').dataset.drOpen).toBe('rebind_port');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // Done: the duration, the result, Run the doctor again and Close.
    const readsBefore = s.reads();
    await waitFor(() => expect(panelOf('fp-hostnet').querySelector('[data-dr-op]')).toHaveTextContent('Done in 14 s.'), POLL);
    const op = panelOf('fp-hostnet').querySelector<HTMLElement>('[data-dr-op]')!;
    expect(op).toHaveTextContent('immich took 12 s to answer again.');
    expect(within(op).getByLabelText('Result')).toHaveTextContent('immich');
    expect(apply()).toBeNull();
    const close = panelOf('fp-hostnet').querySelector<HTMLElement>('[data-dr-cancel]')!;
    expect(close).toHaveTextContent('Close');
    expect(close).toBeEnabled();
    expect(input).toBeEnabled();
    // The op's end reads the report again.
    await waitFor(() => expect(s.reads()).toBeGreaterThan(readsBefore));
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    const reload = panelOf('fp-hostnet').querySelector<HTMLElement>('[data-dr-reload]')!;
    expect(reload).toHaveTextContent('Run the doctor again');
    const n = s.reads();
    await userEvent.click(reload);
    await waitFor(() => expect(s.reads()).toBeGreaterThan(n));
    expect(panelOf('fp-hostnet').hasAttribute('data-dr-open')).toBe(false);

    // Close closes a done panel too.
    await previewRebind();
    await userEvent.click(apply());
    await waitFor(() => expect(panelOf('fp-hostnet').querySelector('[data-dr-cancel]')).toHaveTextContent('Close'), POLL);
    await userEvent.click(panelOf('fp-hostnet').querySelector<HTMLElement>('[data-dr-cancel]')!);
    expect(panelOf('fp-hostnet').hasAttribute('data-dr-open')).toBe(false);
  });

  it('409 drops the plan and offers Preview again', async () => {
    let applyStatus = 409;
    const s = serve({
      preview: (_b, n) => (n === 2 ? json({ error: 'the preview failed: boom' }, 500) : json(REBIND_PLAN)),
      apply: () =>
        applyStatus === 409 ? json({ error: 'the plan is out of date' }, 409) : json({ error: 'docker is down' }, 500),
    });
    const { container } = renderPage(<DoctorRoute />);
    await loaded();
    await previewRebind();
    await userEvent.click(apply());
    const op = panelOf('fp-hostnet').querySelector<HTMLElement>('[data-dr-op]')!;
    await waitFor(() => expect(within(op).getByRole('alert')).toHaveTextContent('the plan is out of date'));
    expect(op).toHaveTextContent(
      'The setup changed since the preview. Nothing was changed. Preview again to see what the fix would do now.'
    );
    // The plan is dropped: no lines, Apply off.
    expect(panelOf('fp-hostnet').querySelector('[data-dr-lines]')).toBeNull();
    expect(apply()).toBeDisabled();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    await userEvent.click(within(panelOf('fp-hostnet')).getByRole('button', { name: 'Preview again' }));
    await waitFor(() => expect(apply()).toBeEnabled());
    expect(op).not.toHaveTextContent('The setup changed');
    expect(s.sent.filter((x) => x.key.endsWith('/preview'))).toHaveLength(2);

    // Another error shows inline as an alert, with no Preview again.
    applyStatus = 500;
    await userEvent.click(apply());
    await waitFor(() => expect(within(op).getByRole('alert')).toHaveTextContent('docker is down'));
    expect(within(panelOf('fp-hostnet')).queryByRole('button', { name: 'Preview again' })).toBeNull();
    // A failed preview too.
    await userEvent.click(panelOf('fp-hostnet').querySelector<HTMLElement>('[data-dr-preview]')!);
    const plan = panelOf('fp-hostnet').querySelector<HTMLElement>('[data-dr-plan]')!;
    await waitFor(() => expect(within(plan).getByRole('alert')).toHaveTextContent('the preview failed: boom'));
    expect(apply()).toBeDisabled();
  });

  it('a busy card survives a refetch without its finding', async () => {
    // The report as the Hub reads it now: hostNet, then hostNet risen to a problem, then gone.
    let findings: DoctorFinding[] = ALL;
    let done = false;
    let accept: () => void = () => {};
    const s = serve({
      findings: () => findings,
      preview: () => json(REBIND_PLAN),
      apply: () => json(REBIND_ACCEPTED, 202),
      record: () => (done ? rebindDone : rebindRunning),
    });
    // The 202 is held: a refetch can land between the click and it.
    const realFetch = globalThis.fetch as unknown as (req: Request) => Promise<Response>;
    vi.stubGlobal('fetch', (req: Request) =>
      new URL(req.url).pathname.endsWith('/apply')
        ? new Promise<Response>((res) => (accept = () => res(realFetch(req))))
        : realFetch(req)
    );
    const { client } = renderPage(<DoctorRoute />);
    await loaded();
    await previewRebind('192.168.1.10');
    await userEvent.click(apply());
    await waitFor(() => expect(panelOf('fp-hostnet').querySelector('[data-dr-progress]')).toHaveTextContent('Applying…'));

    // Before the 202, a refetch without the finding: the card stays, without its action row.
    findings = [diskFull, folderDrift];
    await act(() => client.invalidateQueries({ queryKey: ['doctor'] }));
    await waitFor(() => expect(root().querySelector('[data-dr-fp="fp-backup"]')).toBeNull());
    expect(card('fp-hostnet')).toBeTruthy();
    expect(card('fp-hostnet').querySelector('[data-dr-actions]')).toBeNull();
    expect(panelOf('fp-hostnet').dataset.drOpen).toBe('rebind_port');
    findings = ALL;
    await act(async () => accept());
    await waitFor(() =>
      expect(panelOf('fp-hostnet').querySelector('[data-dr-progress]')).toHaveTextContent('step 2 of 3')
    );
    expect(s.sent.some((x) => x.key.endsWith('/apply'))).toBe(true);
    await waitFor(() => expect(card('fp-hostnet').querySelector('[data-dr-actions]')).toBeTruthy());

    // A refetch moves the card (its severity rose): the panel keeps its state.
    findings = ALL.map((f) => (f.fp === 'fp-hostnet' ? { ...f, severity: 'problem' as const } : f));
    await act(() => client.invalidateQueries({ queryKey: ['doctor'] }));
    await waitFor(() =>
      expect(root().querySelector('section[data-dr-sev="problem"] [data-dr-fp="fp-hostnet"]')).toBeTruthy()
    );
    const p = panelOf('fp-hostnet');
    expect(p.querySelector('[data-dr-progress]')).toHaveTextContent('Applying… 9 s · step 2 of 3: restarting immich');
    expect(p.querySelector<HTMLInputElement>('[data-dr-param="address"]')!.value).toBe('192.168.1.10');

    // A refetch without the finding: the busy card stays, as it was.
    findings = [diskFull, folderDrift];
    await act(() => client.invalidateQueries({ queryKey: ['doctor'] }));
    await waitFor(() => expect(root().querySelector('[data-dr-fp="fp-backup"]')).toBeNull());
    expect(card('fp-hostnet')).toBeTruthy();
    expect(panelOf('fp-hostnet').querySelector('[data-dr-progress]')).toHaveTextContent('step 2 of 3');
    expect(panelOf('fp-hostnet').querySelector<HTMLInputElement>('[data-dr-param="address"]')!.value).toBe(
      '192.168.1.10'
    );
    expect(panelOf('fp-hostnet')).not.toHaveTextContent('That finding is gone');
    // A kept card shows only its panel: no fixes, Mute…, Dismiss or link.
    expect(card('fp-hostnet').querySelector('[data-dr-actions]')).toBeNull();
    expect(card('fp-hostnet').querySelector('[data-dr-fix], [data-dr-mute], [data-dr-link]')).toBeNull();

    // The op ends: the result, then the gone note; Close drops the card.
    done = true;
    await waitFor(() => expect(panelOf('fp-hostnet')).toHaveTextContent('Done in 14 s.'), POLL);
    expect(panelOf('fp-hostnet')).toHaveTextContent('That finding is gone: what produced it changed since.');
    expect(panelOf('fp-hostnet').querySelector('[data-dr-cancel]')).toHaveTextContent('Close');
    await userEvent.click(panelOf('fp-hostnet').querySelector<HTMLElement>('[data-dr-cancel]')!);
    expect(root().querySelector('[data-dr-fp="fp-hostnet"]')).toBeNull();
    expect(hostNet.fp).toBe('fp-hostnet');
  });
});
