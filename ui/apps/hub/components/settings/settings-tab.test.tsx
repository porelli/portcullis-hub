import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import * as React from 'react';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { DeliveryReport, InstanceSignIn, OptionView, RecordView, SaveResult, SettingsPanel, UnitResult } from '@portcullis/api';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { SettingsTab, noFolderText } from './settings-tab';
import { FIX_FIRST } from './save-bar';
import { DEBOUNCE_MS } from '../../lib/settings/values';
import { renderPage, servePage } from '../../test/instance-render';
import { AXE_RULES, type Sent } from '../../test/test-render';
import { editorFolders } from '../../test/editor-render';
import { FAMILY_SETTINGS, SAMBA, familyPanel, familySignIn, previewOf, sambaPanel } from '../../test/fixtures/settings';
import { IMPERSONATING, json, makeSession, type Route } from '../../../../packages/ui/test/session-fixture';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/apps/instance',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

const oldTZ = process.env.TZ;
beforeEach(() => {
  // jsdom has no scrollIntoView.
  Element.prototype.scrollIntoView = vi.fn();
  // The strip and the secrets' dates are the browser's (dayDate, shortDate):
  // the browser is in UTC here, whatever the runner's zone.
  process.env.TZ = 'UTC';
  // Now is the fixtures' day: short dates drop the year only in now's year,
  // so the real clock must not decide.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-22T12:00:00Z'));
});

afterEach(() => {
  if (oldTZ === undefined) delete process.env.TZ;
  else process.env.TZ = oldTZ;
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  localStorage.clear();
  sessionStorage.clear();
});

/** The Samba panel without the stale "guests" row (nothing marked: previews and saves run). */
const sambaClean: SettingsPanel = { ...sambaPanel, directory_groups: [...sambaPanel.directory_groups, 'guests'] };

const sambaSignIn: InstanceSignIn = { ...familySignIn, instance: SAMBA, name: 'Samba · Home', takes_template: false };

const unit = (u: string, o: Partial<UnitResult> = {}): UnitResult => ({ unit: u, ok: true, at: '2026-12-21T18:02:00', ...o });

const saved = (o: Partial<SaveResult> = {}): SaveResult => ({ effect: 'reload', changed: [], ...o });

function deferred<T>() {
  let resolve!: (v: T) => void;
  const p = new Promise<T>((r) => (resolve = r));
  return { p, resolve };
}

type Call = { body: unknown; at: number };

interface Serve {
  id?: string;
  /** GET …/settings: the panel of each read (n counts from 0), or that read's answer. */
  panel?: SettingsPanel | ((n: number) => SettingsPanel | Response | Promise<Response>);
  signin?: InstanceSignIn | null;
  /** POST …/settings/preview: the answer to the n-th preview (from 0). */
  preview?: (body: Record<string, unknown>, n: number) => Response | Promise<Response>;
  /** PUT …/settings answers, in order (then a plain save). */
  puts?: Route[];
  retry?: Route;
  session?: ReturnType<typeof makeSession>;
  /** More routes (they win over the ones above). */
  extra?: Record<string, Route>;
}

function serve(o: Serve = {}) {
  const id = o.id ?? SAMBA;
  const reads = { panel: 0 };
  const previews: Call[] = [];
  const puts = [...(o.puts ?? [])];
  const sent: Sent[] = servePage({
    session: o.session,
    routes: {
      [`GET /api/instances/${id}/settings`]: () => {
        const n = reads.panel++;
        const p = o.panel ?? sambaClean;
        const v = typeof p === 'function' ? p(n) : p;
        return v instanceof Response || v instanceof Promise ? v : json(v);
      },
      [`GET /api/instances/${id}/signin`]: () =>
        o.signin === null ? json({ error: 'sign-in unavailable' }, 503) : json(o.signin ?? (id === SAMBA ? sambaSignIn : familySignIn)),
      [`POST /api/instances/${id}/settings/preview`]: async (req) => {
        const body = (await req.clone().json()) as Record<string, unknown>;
        const n = previews.length;
        previews.push({ body, at: Date.now() });
        return o.preview ? o.preview(body, n) : json(previewOf());
      },
      [`PUT /api/instances/${id}/settings`]: (req) => (puts.shift() ?? (() => json(saved())))(req),
      [`POST /api/instances/${id}/settings/retry`]: o.retry ?? (() => json({ instance: id, units: [] })),
      [`POST /api/instances/${id}/settings/records/shares`]: () => json({ id: 'nnnnnnnn', rev: 'r2' }),
      'GET /api/folders': () => json({ folders: editorFolders }),
      'GET /api/usage': () => json({}),
      // The template pick asks who a new pick blocks (information only).
      'POST /api/signin/impact': () => json({ affected: [], unknown: '' }),
      ...o.extra,
    },
  });
  const count = (method: string, suffix: string) => sent.filter((s) => s.method === method && s.path === `/api/instances/${id}${suffix}`).length;
  return { sent, previews, reads, count };
}

const q = (sel: string) => document.querySelector<HTMLElement>(sel);
const find = (sel: string) =>
  waitFor(() => {
    const el = q(sel);
    if (!el) throw new Error('no ' + sel);
    return el;
  });

/** The tab, once its panel is shown and its first preview answered (when one runs). */
async function show(o: { id?: string; opt?: string | null; extra?: React.ReactNode } = {}) {
  const r = renderPage(
    <>
      {o.extra}
      <SettingsTab id={o.id ?? SAMBA} opt={o.opt} />
    </>,
  );
  await find('form[data-ps-form] [data-ps-bar]');
  return r;
}

/** The tab's section cards' headings (the deliveries card's first word: its head holds Retry too). */
const sectionHeads = (form: HTMLElement) =>
  Array.from(form.querySelectorAll<HTMLElement>('section[id^="ps-"] > h2')).map((h) => (h.firstElementChild?.tagName === 'SPAN' ? h.firstElementChild.textContent : h.textContent));

const barText = () => q('[data-ps-bar-text]')!.textContent || '';
const workgroup = () => screen.getByRole('textbox', { name: 'Workgroup' }) as HTMLInputElement;
const saveBtn = () => q('[data-action="save"]') as HTMLButtonElement;

/**
 * With vi.useFakeTimers: move the test's clock by ms, then let the mocked
 * fetches and their answers (promise chains, no timers) run.
 */
async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  for (let i = 0; i < 20; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

/** The clock is the test's from here (the panel is read): only setTimeout, so React and the fetches run as ever. */
function fakeClock() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  // Testing Library's async wrapper (userEvent's, waitFor's) waits on a
  // setTimeout(0) and moves fake clocks only through a global `jest`: give
  // it vitest's (afterEach's unstubAllGlobals takes it away).
  vi.stubGlobal('jest', { advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(ms) });
}

describe('<SettingsTab>', () => {
  it('renders strip, sections, ports and the bar', async () => {
    const { previews } = serve({
      panel: {
        ...sambaClean,
        deliveries: {
          pending: true,
          trigger: 'settings saved',
          units: { 'env:file': unit('env:file'), 'file:smb.conf': unit('file:smb.conf', { message: '3 shares' }) },
        },
      },
    });
    const { container } = await show();
    const form = q('form[data-ps-form]')!;
    expect(form).toHaveAttribute('novalidate');
    expect(q('[data-ps-strip]')).toHaveTextContent('Deliveries· a run is queued (settings saved)');
    expect(Array.from(document.querySelectorAll('[data-unit]')).map((u) => u.getAttribute('data-unit'))).toEqual(['env:file', 'file:smb.conf']);
    // The section strip, then the strip, the sections as cards, the ports and the bar, in that order.
    const nav = screen.getByRole('navigation', { name: 'Settings sections' });
    expect(Array.from(nav.querySelectorAll('a')).map((a) => a.textContent)).toEqual(['Deliveries', 'Sign-in', 'General', 'Shares', 'People', 'Ports']);
    expect(sectionHeads(form)).toEqual(['Deliveries', 'Sign-in', 'General', 'Shares', 'People', 'Ports']);
    const order = [nav, q('[data-ps-strip]')!, q('[data-signin-pick-section]') ?? q('#ps-signin')!, q('[data-opt="workgroup"]')!, q('[data-records="shares"]')!, q('[data-rows="quota"]')!, q('[data-ports]')!, q('[data-ps-bar]')!];
    for (let i = 1; i < order.length; i++) {
      expect(order[i - 1]!.compareDocumentPosition(order[i]!) & Node.DOCUMENT_POSITION_FOLLOWING, `item ${i} follows`).toBeTruthy();
    }
    // Every option of the panel has its frame; secrets show their state only.
    for (const o of sambaClean.options) expect(q(`[data-opt="${o.key}"]`), o.key).toBeTruthy();
    expect(q('[data-opt="admin_pw"]')).toHaveTextContent('Set (updated 9 Dec 2026, generated)');
    expect(q('[data-who="quota"]')).toBeTruthy();
    expect(q('[data-port-row="SMB_PORT"]')).toBeTruthy();
    // The bar: nothing to save yet; the first preview ran at once.
    expect(barText()).toContain('No unsaved changes.');
    expect(saveBtn()).toBeDisabled();
    await waitFor(() => expect(previews.length).toBe(1));
    expect(previews[0]!.body).toEqual({});
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('retry posts and shows the run', async () => {
    const report: DeliveryReport = { instance: SAMBA, units: [unit('hook:sync-users', { message: 'synced 3 people', at: '2026-12-22T08:00:00' })] };
    const { sent } = serve({
      panel: {
        ...sambaClean,
        deliveries: { pending: false, units: { 'hook:sync-users': unit('hook:sync-users', { ok: false, error: 'smbpasswd failed' }) } },
      },
      retry: () => json(report),
    });
    await show();
    const row = () => q('[data-unit="hook:sync-users"]')!;
    expect(row()).toHaveTextContent('failed: smbpasswd failed');
    // The old hook: Retry is [data-action="retry"].
    expect(screen.getByRole('button', { name: 'Retry' })).toBe(q('[data-action="retry"]'));
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(row()).toHaveTextContent('Hook sync-userslast applied: synced 3 people22 Dec 08:00'));
    const posts = sent.filter((s) => s.method === 'POST' && s.path.endsWith('/settings/retry'));
    expect(posts).toHaveLength(1);
    // The handler reads no body: none is sent.
    expect(posts[0]!.body).toBeUndefined();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled();
  });

  it('a refused retry shows inline, never a toast', async () => {
    serve({ retry: () => json({ error: 'another run is busy' }, 409) });
    await show();
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    const err = await find('[data-ps-strip-error]');
    expect(err).toHaveAttribute('role', 'alert');
    expect(err).toHaveTextContent('Refused (409): another run is busy');
    expect(document.querySelector('[data-sonner-toast]')).toBeNull();
  });

  it('editing debounces one preview after 400 ms and shows the bar lines', async () => {
    const { previews } = serve({
      preview: (b) =>
        json(
          previewOf({
            effect: 'reload',
            records: ['Adds the share Untitled (not served until it has a name)'],
            options: b.person ? { quota: { people: [], changes: 2, no_access: {} } } : {},
          }),
        ),
    });
    await show();
    await waitFor(() => expect(previews.length).toBe(1));
    fakeClock();
    // Keys 300 ms apart (under the debounce): the timer starts again at each.
    await userEvent.setup({ delay: 300, advanceTimers: vi.advanceTimersByTime }).type(workgroup(), 'XY');
    expect(previews.length).toBe(1);
    // The last key, with no wait after it: the clock stands at that key.
    const user = userEvent.setup({ delay: null, advanceTimers: vi.advanceTimersByTime });
    await user.type(workgroup(), 'Z');
    // Nothing is asked until 400 ms after the last key.
    expect(previews.length).toBe(1);
    await advance(DEBOUNCE_MS - 1);
    expect(previews.length).toBe(1);
    // Then one preview, of the whole edit.
    await advance(1);
    expect(previews.length).toBe(2);
    expect(previews[1]!.body).toEqual({ values: { workgroup: 'WORKGROUPXYZ' } });
    await advance(1000);
    expect(previews.length).toBe(2);
    expect(q('[data-ps-effect]')).toHaveTextContent('Saving reloads Samba · Home');
    expect(Array.from(document.querySelectorAll('[data-ps-records] li')).map((l) => l.textContent)).toEqual([
      'Adds the share Untitled (not served until it has a name)',
    ]);
    expect(q('[data-ps-changes]')).toBeNull();
    // A person-value change: "Quota: 2 people get a new value".
    await user.selectOptions(q('[data-resolve][data-key="quota"]') as HTMLSelectElement, '');
    await advance(DEBOUNCE_MS);
    expect(q('[data-ps-changes]')).toHaveTextContent('Quota: 2 people get a new value');
    expect(previews.length).toBe(3);
    // Before its preview answers, a changed body says "Checking what saving does…".
    await user.type(workgroup(), '1');
    expect(q('[data-ps-effect]')).toHaveTextContent('Checking what saving does…');
    expect(saveBtn()).toBeEnabled();
  });

  it('Save during a preview still saves once', async () => {
    const late = deferred<Response>();
    const { previews, count, sent } = serve({
      panel: (n) => (n === 0 ? sambaClean : { ...sambaClean, instance: { ...sambaClean.instance, workgroup: 'WORKGROUPX' } }),
      // The edit's preview hangs until the test lets it answer.
      preview: (_b, n) => (n === 1 ? late.p : json(previewOf({ effect: 'reload' }))),
      puts: [() => json(saved({ changed: ['workgroup'] }))],
    });
    await show();
    await waitFor(() => expect(previews.length).toBe(1));
    await userEvent.type(workgroup(), 'X');
    await waitFor(() => expect(previews.length).toBe(2), { timeout: 2000 });
    // The preview is in flight: Save is still there and enabled.
    expect(saveBtn()).toBeEnabled();
    await userEvent.click(saveBtn());
    await waitFor(() => expect(q('[data-ps-flash]')).toHaveTextContent('Saved. Changed: Workgroup.'));
    expect(count('PUT', '/settings')).toBe(1);
    expect(sent.find((s) => s.method === 'PUT')!.body).toEqual({ values: { workgroup: 'WORKGROUPX' } });
    // The old preview answers now: it says nothing about the new state.
    late.resolve(json(previewOf({ effect: 'restart' })));
    await new Promise((r) => setTimeout(r, 50));
    expect(barText()).toContain('No unsaved changes.');
    expect(barText()).not.toContain('restarts');
    expect(workgroup().value).toBe('WORKGROUPX');
    expect(count('PUT', '/settings')).toBe(1);
  });

  it("a stale preview answer doesn't overwrite the bar", async () => {
    const first = deferred<Response>();
    const { previews } = serve({ preview: (_b, n) => (n === 1 ? first.p : json(previewOf({ effect: 'reload' }))) });
    await show();
    await waitFor(() => expect(previews.length).toBe(1));
    fakeClock();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.type(workgroup(), 'A');
    await advance(DEBOUNCE_MS);
    expect(previews.length).toBe(2);
    await user.type(workgroup(), 'B');
    await advance(DEBOUNCE_MS);
    expect(previews.length).toBe(3);
    expect(q('[data-ps-effect]')).toHaveTextContent('Saving reloads Samba · Home');
    // The older request answers last, for another body and effect: dropped.
    first.resolve(json(previewOf({ effect: 'restart' })));
    await advance(0);
    expect(q('[data-ps-effect]')).toHaveTextContent('Saving reloads Samba · Home');
  });

  it('server error with field lands at the field; without field in the bar', async () => {
    serve({
      puts: [
        () => json({ error: 'setting workgroup: too long', field: 'settings.workgroup', code: 'invalid' }, 400),
        () => json({ error: 'boom', field: 'settings.workgroup' }, 500),
        () => json({ error: 'setting shares/aaaaaaaa/name: taken', field: 'settings.shares.record.aaaaaaaa.name', code: 'conflict' }, 409),
        () => json({ error: 'port SMB_PORT_BIND: not an address', field: 'ports.SMB_PORT_BIND' }, 400),
        () => json({ error: 'setting quota: group family_kids was renamed', field: 'settings.quota.group.family_kids' }, 409),
        () => json({ error: 'setting quota for lea: too big', field: 'settings.quota.person.lea' }, 400),
        () => json({ error: 'something else' }, 400),
      ],
    });
    await show();
    await userEvent.type(workgroup(), 'X');
    const err = () => q('[data-err-for="workgroup"]')!;
    const barErr = () => q('[data-ps-bar-error]');

    await userEvent.click(saveBtn());
    await waitFor(() => expect(err()).toHaveTextContent('setting workgroup: too long'));
    expect(err()).not.toHaveAttribute('hidden');
    expect(err()).toHaveAttribute('role', 'alert');
    expect(barErr()).toHaveTextContent('See Workgroup.');

    // A 5xx never names a field: the bar.
    await userEvent.click(saveBtn());
    await waitFor(() => expect(barErr()).toHaveTextContent('Error 500: boom'));
    expect(err()).toHaveAttribute('hidden');

    // A record field: at the field, "see Share 1 › Share name".
    await userEvent.click(saveBtn());
    await waitFor(() => expect(q('[data-err-for="shares/aaaaaaaa/name"]')).toHaveTextContent('Refused (409): setting shares/aaaaaaaa/name: taken'));
    expect(barErr()).toHaveTextContent('Refused (409): see Share 1 › Share name.');

    // A port's bind address: at its row.
    await userEvent.click(saveBtn());
    await waitFor(() => expect(q('[data-port-row="SMB_PORT"] [data-port-err]')).toHaveTextContent('port SMB_PORT_BIND: not an address'));
    expect(barErr()).toHaveTextContent('See SMB.');
    expect(q('[data-err-for="shares/aaaaaaaa/name"]')).toHaveAttribute('hidden');

    // A group row: at that row.
    await userEvent.click(saveBtn());
    await waitFor(() => expect(barErr()).toHaveTextContent('Refused (409): see Quota.'));
    const kids = Array.from(document.querySelectorAll<HTMLElement>('[data-rows="quota"] [data-row]')).find((r) =>
      r.querySelector<HTMLInputElement>('[data-row-group]')?.value === 'family_kids',
    )!;
    expect(kids).toHaveTextContent('Refused (409): setting quota: group family_kids was renamed');

    // One person's value: at the option's own slot.
    await userEvent.click(saveBtn());
    await waitFor(() => expect(q('[data-err-for="quota"]')).toHaveTextContent('setting quota for lea: too big'));
    expect(q('[data-err-for="quota"]')).not.toHaveAttribute('hidden');
    expect(q('[data-err-for="quota"]')).toHaveAttribute('role', 'alert');
    expect(barErr()).toHaveTextContent('See Quota.');
    expect(kids).not.toHaveTextContent('family_kids was renamed');

    // No field: the bar.
    await userEvent.click(saveBtn());
    await waitFor(() => expect(barErr()).toHaveTextContent('something else'));
    expect(document.querySelector('[data-sonner-toast]')).toBeNull();
  });

  it('sign-in, template and public refusals land at their blocks', async () => {
    const { previews } = serve({
      id: FAMILY_SETTINGS,
      panel: familyPanel,
      puts: [
        () => json({ error: 'template strict: no longer available', field: 'sign_in_template' }, 409),
        () => json({ error: 'the template refuses it', field: 'sign_in' }, 400),
        () => json({ error: 'listed shares: too many', field: 'public_access' }, 400),
      ],
    });
    await show({ id: FAMILY_SETTINGS });
    // The sign-in data is read and shown under its heading.
    // No sections of its own: the options' card has no heading (the old optionsHtml).
    expect(sectionHeads(q('form[data-ps-form]')!)).toEqual(['Deliveries', 'Sign-in', 'Public exceptions']);
    expect(q('[data-opt="max_upload"]')).toBeTruthy();
    const pick = q('[data-signin-pick]') as HTMLSelectElement;
    expect(Array.from(pick.options).map((o) => o.textContent)).toContain('Strict · 10.0 / 5');
    await userEvent.selectOptions(pick, 'strict');
    await waitFor(() => expect(previews.length).toBe(2), { timeout: 2000 });
    await userEvent.click(saveBtn());
    await waitFor(() => expect(q('[data-signin-pick-err]')).toHaveTextContent('Refused (409): template strict: no longer available'));
    expect(q('[data-ps-bar-error]')).toHaveTextContent('Refused (409): see Sign-in.');
    await userEvent.click(saveBtn());
    await waitFor(() => expect(q('[data-signin-err]')).toHaveTextContent('the template refuses it'));
    expect(q('[data-ps-bar-error]')).toHaveTextContent('See Sign-in mode.');
    await userEvent.click(saveBtn());
    await waitFor(() => expect(q('[data-public-err]')).toHaveTextContent('listed shares: too many'));
    expect(q('[data-ps-bar-error]')).toHaveTextContent('See Public exceptions.');
  });

  it('a new pick clears its refusal (the old pickChanged)', async () => {
    const { previews } = serve({
      id: FAMILY_SETTINGS,
      panel: familyPanel,
      puts: [() => json({ error: 'template strict: no longer available', field: 'sign_in_template' }, 409)],
    });
    await show({ id: FAMILY_SETTINGS });
    const pick = q('[data-signin-pick]') as HTMLSelectElement;
    await userEvent.selectOptions(pick, 'strict');
    await waitFor(() => expect(previews.length).toBe(2), { timeout: 2000 });
    await userEvent.click(saveBtn());
    await waitFor(() => expect(q('[data-signin-pick-err]')).toHaveTextContent('Refused (409): template strict: no longer available'));
    // Another edit keeps it; a new pick clears it at once.
    await userEvent.type(q('[data-opt="max_upload"] input')!, '1');
    expect(q('[data-signin-pick-err]')).toHaveTextContent('Refused (409)');
    await userEvent.selectOptions(pick, '');
    await waitFor(() => expect(q('[data-signin-pick-err]')!.textContent).toBe(''));
  });

  it('409 offers Reload and keeps the draft', async () => {
    const { reads, count } = serve({
      puts: [() => json({ error: 'setting shares: the records changed elsewhere', field: 'settings.shares', code: 'stale' }, 409)],
    });
    await show();
    await userEvent.type(workgroup(), 'X');
    await userEvent.click(saveBtn());
    await waitFor(() => expect(q('[data-ps-bar-error]')).toHaveTextContent('Refused (409): see Shares.'));
    expect(q('[data-err-for="shares"]')).toHaveTextContent('Refused (409): setting shares: the records changed elsewhere');
    // The draft is kept.
    expect(workgroup().value).toBe('WORKGROUPX');
    expect(saveBtn()).toBeEnabled();
    const reload = within(q('[data-ps-bar]')!).getByRole('button', { name: 'Reload' });
    // Reload asks first: Keep my changes (focused) keeps the draft.
    await userEvent.click(reload);
    let dlg = await screen.findByRole('dialog');
    expect(dlg).toHaveTextContent('Reload the settings?');
    expect(within(dlg).getByRole('button', { name: 'Keep my changes' })).toHaveFocus();
    await userEvent.click(within(dlg).getByRole('button', { name: 'Keep my changes' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(workgroup().value).toBe('WORKGROUPX');
    expect(reads.panel).toBe(1);
    // Reload: the panel is read again and the draft goes.
    await userEvent.click(within(q('[data-ps-bar]')!).getByRole('button', { name: 'Reload' }));
    dlg = await screen.findByRole('dialog');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(reads.panel).toBe(2));
    await waitFor(() => expect(workgroup().value).toBe('WORKGROUP'));
    expect(barText()).toContain('No unsaved changes.');
    expect(q('[data-ps-bar-error]')).toBeNull();
    expect(count('PUT', '/settings')).toBe(1);
  });

  it('a refused Save previews again; an edit after it keeps the refusal and Reload until Discard', async () => {
    const inFlight = deferred<Response>();
    const { previews } = serve({
      // The edit's preview hangs: Save is clicked while it is asked.
      preview: (_b, n) => (n === 1 ? inFlight.p : json(previewOf({ effect: 'reload' }))),
      puts: [() => json({ error: 'setting shares: the records changed elsewhere', field: 'settings.shares', code: 'stale' }, 409)],
    });
    await show();
    await waitFor(() => expect(previews.length).toBe(1));
    await userEvent.type(workgroup(), 'X');
    await waitFor(() => expect(previews.length).toBe(2), { timeout: 2000 });
    await userEvent.click(saveBtn());
    await waitFor(() => expect(q('[data-ps-bar-error]')).toHaveTextContent('Refused (409): see Shares.'));
    // The save dropped that answer; the kept draft is previewed again.
    inFlight.resolve(json(previewOf({ effect: 'restart' })));
    await waitFor(() => expect(previews.length).toBe(3));
    expect(previews[2]!.body).toEqual({ values: { workgroup: 'WORKGROUPX' } });
    await waitFor(() => expect(q('[data-ps-effect]')).toHaveTextContent('Saving reloads Samba · Home'));
    expect(q('[data-ps-effect]')).not.toHaveTextContent('Checking what saving does…');
    const bar = () => within(q('[data-ps-bar]')!);

    // An edit after the refusal: its preview answers; the refusal and Reload stay.
    await userEvent.type(workgroup(), 'Y');
    await waitFor(() => expect(previews.length).toBe(4), { timeout: 2000 });
    expect(previews[3]!.body).toEqual({ values: { workgroup: 'WORKGROUPXY' } });
    await waitFor(() => expect(q('[data-ps-effect]')).toHaveTextContent('Saving reloads Samba · Home'));
    expect(q('[data-ps-bar-error]')).toHaveTextContent('Refused (409): see Shares.');
    expect(q('[data-err-for="shares"]')).toHaveTextContent('Refused (409): setting shares: the records changed elsewhere');
    expect(bar().getByRole('button', { name: 'Reload' })).toBeEnabled();

    // Discard ends it.
    await userEvent.click(q('[data-action="discard"]')!);
    await waitFor(() => expect(workgroup().value).toBe('WORKGROUP'));
    expect(q('[data-ps-bar-error]')).toBeNull();
    expect(bar().queryByRole('button', { name: 'Reload' })).toBeNull();
  });

  it('while a save runs the options are inert (the old .ps-saving); a refusal makes them live again', async () => {
    const put = deferred<Response>();
    const { sent } = serve({ puts: [() => put.p] });
    await show();
    await userEvent.type(workgroup(), 'X');
    await userEvent.click(saveBtn());
    await waitFor(() => expect(q('[data-ps-bar]')).toHaveTextContent('Saving…'));
    // The options can't take text the next Save wouldn't send.
    const options = workgroup().closest('[inert]');
    expect(options).not.toBeNull();
    expect(options).toContainElement(q('[data-opt="admin_pw"]'));
    // Save and the bar are not inside it.
    expect(options).not.toContainElement(q('[data-ps-bar]'));
    put.resolve(json({ error: 'setting shares: the records changed elsewhere', field: 'settings.shares', code: 'stale' }, 409));
    await waitFor(() => expect(q('[data-ps-bar-error]')).toHaveTextContent('Refused (409): see Shares.'));
    expect(workgroup().closest('[inert]')).toBeNull();
    expect(workgroup().value).toBe('WORKGROUPX');
    expect(sent.filter((s) => s.method === 'PUT').map((s) => s.body)).toEqual([{ values: { workgroup: 'WORKGROUPX' } }]);
  });

  it('after a save the form keeps the saved values (never the pre-save ones) until the panel is read; typed secrets go at once', async () => {
    const secret = 'hunter2-typed-secret';
    const reread = deferred<Response>();
    const savedPanel = { ...sambaClean, instance: { ...sambaClean.instance, workgroup: 'WORKGROUPX' } };
    const { reads } = serve({
      panel: (n) => (n === 0 ? sambaClean : reread.p),
      puts: [() => json(saved({ changed: ['workgroup', 'admin_pw'] }))],
    });
    await show();
    await userEvent.type(workgroup(), 'X');
    await userEvent.click(within(q('[data-opt="admin_pw"]')!).getByRole('button', { name: 'Replace' }));
    await userEvent.type((await find('[data-secret-input="admin_pw"]')) as HTMLInputElement, secret);
    await userEvent.click(saveBtn());
    await waitFor(() => expect(reads.panel).toBe(2));
    // The PUT answered, the panel isn't read yet: the saved value shows, the secret is gone.
    expect(workgroup().value).toBe('WORKGROUPX');
    expect(q('[data-secret-input="admin_pw"]')).toBeNull();
    expect(document.documentElement.outerHTML).not.toContain(secret);
    reread.resolve(json(savedPanel));
    await waitFor(() => expect(q('[data-ps-flash]')).toHaveTextContent('Saved.'));
    expect(workgroup().value).toBe('WORKGROUPX');
    expect(barText()).toContain('No unsaved changes.');
    expect(q('[data-secret-input="admin_pw"]')).toBeNull();
  });

  it('a failed read after a Save says why: no old values next to "Saved"', async () => {
    serve({
      panel: (n) => (n === 0 ? sambaClean : json({ error: 'the hub is busy' }, 503)),
      puts: [() => json(saved({ changed: ['workgroup'] }))],
    });
    await show();
    await userEvent.type(workgroup(), 'X');
    await userEvent.click(saveBtn());
    const err = await screen.findByText(/^Failed to load settings: /);
    expect(err).toHaveAttribute('role', 'alert');
    expect(err).toHaveTextContent('the hub is busy');
    expect(q('[data-ps-flash]')).toBeNull();
    expect(q('form[data-ps-form]')).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Workgroup' })).toBeNull();
  });

  it('Discard restores the panel and empties secrets', async () => {
    const secret = 'hunter2-typed-secret';
    const { previews, reads } = serve();
    await show({ extra: <a href="/apps/">All apps</a> });
    await waitFor(() => expect(previews.length).toBe(1));
    expect(q('[data-action="discard"]')).toBeDisabled();
    const box = q('[data-opt="admin_pw"]')!;
    await userEvent.click(within(box).getByRole('button', { name: 'Replace' }));
    const input = (await find('[data-secret-input="admin_pw"]')) as HTMLInputElement;
    await userEvent.type(input, secret.slice(0, 8));
    await waitFor(() => expect(previews.length).toBe(2), { timeout: 2000 });
    expect(previews[1]!.body).toEqual({ secrets: { admin_pw: { value: secret.slice(0, 8) } } });
    // Every secret edit previews again (the preview's key hides the text).
    await userEvent.type(input, secret.slice(8));
    await waitFor(() => expect(previews.length).toBe(3), { timeout: 2000 });
    expect(previews[2]!.body).toEqual({ secrets: { admin_pw: { value: secret } } });
    await userEvent.type(workgroup(), 'X');
    // The typed text is in the field only: never in the markup, the URL or storage.
    expect(input.value).toBe(secret);
    expect(document.documentElement.outerHTML).not.toContain(secret);
    expect(window.location.href).not.toContain(secret);

    // The old pageDirty: an enabled Discard is unsaved work, so leaving asks.
    let followed = false;
    const stop = (e: MouseEvent) => {
      if (!(e.target instanceof Element && e.target.closest('a[href]'))) return;
      if (!e.defaultPrevented) followed = true;
      e.preventDefault(); // jsdom can't navigate
    };
    window.addEventListener('click', stop);
    try {
      expect(q('[data-action="discard"]')).toBeEnabled();
      await userEvent.click(screen.getByRole('link', { name: 'All apps' }));
      const dlg = await screen.findByRole('dialog');
      expect(dlg).toHaveTextContent('Leave Samba · Home?');
      await userEvent.click(within(dlg).getByRole('button', { name: 'Stay' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(followed).toBe(false);

      await userEvent.click(q('[data-action="discard"]')!);
      await waitFor(() => expect(reads.panel).toBe(2));
      // Discarded: no unsaved work, the link is followed without asking.
      expect(q('[data-action="discard"]')).toBeDisabled();
      await userEvent.click(screen.getByRole('link', { name: 'All apps' }));
      expect(followed).toBe(true);
      expect(screen.queryByRole('dialog')).toBeNull();
    } finally {
      window.removeEventListener('click', stop);
    }
    expect(q('[data-secret-input="admin_pw"]')).toBeNull();
    expect(workgroup().value).toBe('WORKGROUP');
    expect(barText()).toContain('No unsaved changes.');
    // Replace again: a new, empty field.
    await userEvent.click(within(q('[data-opt="admin_pw"]')!).getByRole('button', { name: 'Replace' }));
    expect(((await find('[data-secret-input="admin_pw"]')) as HTMLInputElement).value).toBe('');
    expect(document.documentElement.outerHTML).not.toContain(secret);
    const stored = [...Object.keys(localStorage), ...Object.values(localStorage), ...Object.keys(sessionStorage), ...Object.values(sessionStorage)];
    expect(stored.join(' ')).not.toContain(secret);
  });

  it('?opt=shares scrolls and flashes; unknown opt note', async () => {
    serve();
    await show({ opt: 'shares' });
    const box = await find('[data-opt="shares"][data-opt-flash]');
    expect(box.scrollIntoView).toHaveBeenCalled();
    expect(q('[data-opt-note]')).toBeNull();
    // The flash is the attribute only: React's className of the option is untouched.
    const flashedClass = box.className;
    cleanup();
    serve();
    await show({ opt: 'nope' });
    expect(await find('[data-opt-note]')).toHaveTextContent('No setting nope: showing all');
    expect(q('[data-opt-flash]')).toBeNull();
    expect(q('[data-opt="shares"]')!.className).toBe(flashedClass);
  });

  it('dirty settings make leaving ask', async () => {
    serve();
    await show({ extra: <a href="/apps/">All apps</a> });
    await userEvent.type(workgroup(), 'X');
    const stop = (e: MouseEvent) => e.preventDefault(); // jsdom can't navigate
    window.addEventListener('click', stop);
    try {
      await userEvent.click(screen.getByRole('link', { name: 'All apps' }));
      const dlg = await screen.findByRole('dialog');
      expect(dlg).toHaveTextContent('Leave Samba · Home?');
      await userEvent.click(within(dlg).getByRole('button', { name: 'Stay' }));
    } finally {
      window.removeEventListener('click', stop);
    }
    expect(workgroup().value).toBe('WORKGROUPX');
  });

  // ── Task 8 carries ─────────────────────────────────────────────────

  it('Use default resets an instance option; the default is said', async () => {
    const { previews } = serve();
    await show();
    // motd has no value and no default text: "not set"; workgroup is set: Use default.
    expect(q('[data-opt="motd"]')).toHaveTextContent('not set');
    const use = within(q('[data-opt="workgroup"]')!).getByRole('button', { name: 'Use default' });
    expect(use).toHaveAttribute('data-action', 'use-default');
    await userEvent.click(use);
    expect(q('[data-opt="workgroup"]')).toHaveTextContent('template default (WORKGROUP)');
    expect(within(q('[data-opt="workgroup"]')!).queryByRole('button', { name: 'Use default' })).toBeNull();
    await waitFor(() => expect(previews.length).toBe(2), { timeout: 2000 });
    expect(previews[1]!.body).toEqual({ values: { workgroup: null } });
  });

  // Plan 7c Task 5 (the brief's folder.test.tsx case: the behaviour is
  // this tab's onFolder; <FolderPick> only reports the choice).
  it('choosing or leaving a shared folder opens the assignment preview, not the draft', async () => {
    const use = (key: string, subpath = '') => ({ instance: SAMBA, key, label: key, subpath, access: 'write', declared: true, read_only: false });
    const folders = [
      { ...editorFolders[0]!, uses: [use('media', '2026'), use('shares/aaaaaaaa/folder')] },
      { ...editorFolders[1]!, uses: [use('shares/bbbbbbbb/folder')] },
    ];
    const media: OptionView = { ...sambaClean.options[0]!, key: 'media', label: 'Media', type: 'path', default: '/srv/media', default_display: '/srv/media', description: '' };
    const panel: SettingsPanel = { ...sambaClean, options: [...sambaClean.options, media], instance: { ...sambaClean.instance, media: 'folder:photos/2026' } };
    const plan = (folder: string) => ({ folder, gid: 10100, path: '/srv/' + folder, uses: [], restarts: [], downtime: '', lines: ['Nothing on disk changes.'], plan_hash: 'h-' + folder });
    const { previews, sent, reads } = serve({
      panel,
      extra: {
        'GET /api/folders': () => json({ folders }),
        'POST /api/folders/docs/assign/preview': () => json(plan('docs')),
        'POST /api/folders/photos/assign/preview': () => json(plan('photos')),
        'POST /api/folders/photos/assign/apply': () =>
          json({ op_id: 'op-9', op: 'folder_assign', instance: '_folder.photos', poll: '/api/folders/photos/op', folder: 'photos' }, 202),
        'GET /api/folders/photos/op': () => json({ op: 'folder_assign', op_id: 'op-9', at: '2026-12-22T12:04:00Z', ok: true, running: false, result: { add: '0', remove: '1' } }),
      },
    });
    await show();
    const assigns = (what: string) => sent.filter((s) => s.method === 'POST' && s.path.endsWith('/assign/' + what));

    // A record's folder field: choosing Paperwork opens the preview with that field's use added.
    const field = q('[data-opt="shares/aaaaaaaa/folder"]')!;
    await userEvent.click(await within(field).findByRole('button', { name: 'Change…' }));
    await userEvent.click(await within(field).findByRole('button', { name: /Shared folder: Paperwork/ }));
    const dlg = await screen.findByRole('dialog', { name: 'Assign Samba · Home to Paperwork' });
    expect(dlg.querySelector('[data-fd-actions]')!.textContent).toContain('Opened from Samba · Home’s Settings: Share 1 › Folder → Shared folder.');
    await waitFor(() => expect(assigns('preview')).toHaveLength(1));
    expect(assigns('preview')[0]!).toMatchObject({
      path: '/api/folders/docs/assign/preview',
      body: { uses: [{ instance: SAMBA, key: 'shares/bbbbbbbb/folder' }, { instance: SAMBA, key: 'shares/aaaaaaaa/folder' }] },
    });
    // Cancel: nothing applied, the field shows the stored folder, the draft is untouched.
    await userEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(q('#folder-modal-box')).toBeNull());
    expect(q('[data-opt="shares/aaaaaaaa/folder"]')!.textContent).toContain('Photos');
    await new Promise((r) => setTimeout(r, 500));
    expect(previews.length).toBe(1);
    expect(barText()).toContain('No unsaved changes.');
    expect(reads.panel).toBe(1);
    expect(sent.some((s) => s.method === 'PUT')).toBe(false);

    // An option on a shared folder: Change… to the same folder keeps its subfolder.
    const opt = q('[data-opt="media"]')!;
    await userEvent.click(within(opt).getByRole('button', { name: 'Change…' }));
    await userEvent.click(await within(opt).findByRole('button', { name: /Shared folder: Photos/ }));
    await screen.findByRole('dialog', { name: 'Assign Samba · Home to Photos' });
    await waitFor(() => expect(assigns('preview')).toHaveLength(2));
    expect(assigns('preview')[1]!.body).toEqual({
      uses: [
        { instance: SAMBA, key: 'media', subpath: '2026' },
        { instance: SAMBA, key: 'shares/aaaaaaaa/folder' },
      ],
    });
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(q('#folder-modal-box')).toBeNull());

    // Use the default leaves the folder: its use removed; after the apply the panel is read again.
    await userEvent.click(within(q('[data-opt="media"]')!).getByRole('button', { name: 'Use the default' }));
    const leave = await screen.findByRole('dialog', { name: 'Assign shared folder Photos' });
    await waitFor(() => expect(assigns('preview')).toHaveLength(3));
    expect(assigns('preview')[2]!.body).toEqual({ uses: [{ instance: SAMBA, key: 'shares/aaaaaaaa/folder' }] });
    const apply = leave.querySelector<HTMLButtonElement>('[data-fd-apply]')!;
    await waitFor(() => expect(apply.disabled).toBe(false));
    await userEvent.click(apply);
    await waitFor(() => expect(leave.querySelector('[data-fd-result="ok"]')).not.toBeNull());
    expect(assigns('apply')[0]!.body).toEqual({ plan_hash: 'h-photos', uses: [{ instance: SAMBA, key: 'shares/aaaaaaaa/folder' }] });
    expect(reads.panel).toBe(1);
    await userEvent.click(leave.querySelector<HTMLButtonElement>('[data-fd-actions] [data-fd-close]')!);
    await waitFor(() => expect(reads.panel).toBe(2));
    // The settings save never carried a folder value.
    expect(sent.some((s) => s.method === 'PUT')).toBe(false);
    expect(previews.every((p) => !JSON.stringify(p.body).includes('folder:'))).toBe(true);
  });

  it('leaving a folder that is gone says so inline; nothing opens', async () => {
    const media: OptionView = { ...sambaClean.options[0]!, key: 'media', label: 'Media', type: 'path', default: '/srv/media', default_display: '/srv/media', description: '' };
    const panel: SettingsPanel = { ...sambaClean, options: [...sambaClean.options, media], instance: { ...sambaClean.instance, media: 'folder:gone' } };
    const { sent, reads } = serve({ panel });
    await show();
    const opt = q('[data-opt="media"]')!;
    await waitFor(() => expect(opt.textContent).toContain('gone (missing)'));
    await userEvent.click(await within(opt).findByRole('button', { name: 'Use the default' }));
    expect(await find('[data-folder-note="media"]')).toHaveTextContent(noFolderText('gone'));
    expect(noFolderText('gone')).toBe('No shared folder gone.');
    expect(q('#folder-modal-box')).toBeNull();
    expect(document.querySelector('[data-sonner-toast]')).toBeNull();
    expect(sent.some((s) => s.path.includes('/assign/'))).toBe(false);
    expect(reads.panel).toBe(1);
    expect(barText()).toContain('No unsaved changes.');
  });

  it('every mark blocks Save: an editor, a new row, a saved stale row, a record field, a bad token', async () => {
    // A saved row whose group left the directory (the fixture's "guests"): marked at once.
    const { previews, count } = serve({ panel: sambaPanel });
    await show();
    await userEvent.type(workgroup(), 'X');
    await waitFor(() => expect(barText()).toContain(FIX_FIRST));
    await userEvent.click(saveBtn());
    expect(q('[data-ps-bar-error]')).toHaveTextContent(FIX_FIRST);
    // Nothing is sent while a value is marked: no preview, no save.
    await new Promise((r) => setTimeout(r, 500));
    expect(previews.length).toBe(0);
    expect(count('PUT', '/settings')).toBe(0);
    cleanup();

    // A new group row without a group; a record field's empty size.
    const second = serve();
    await show();
    await waitFor(() => expect(second.previews.length).toBe(1));
    await userEvent.click(within(q('[data-opt="tm_quota"]')!).getByRole('button', { name: /Add group/ }));
    await waitFor(() => expect(barText()).toContain(FIX_FIRST));
    await userEvent.click(within(q('[data-opt="tm_quota"]')!).getByRole('button', { name: /Remove the row for the new group/ }));
    await waitFor(() => expect(barText()).not.toContain(FIX_FIRST));
    const limit = within(q('[data-opt="shares/aaaaaaaa/limit"]')!).getByRole('spinbutton');
    await userEvent.type(limit, '5');
    await userEvent.clear(limit);
    await waitFor(() => expect(barText()).toContain(FIX_FIRST));
    await userEvent.click(saveBtn());
    expect(second.count('PUT', '/settings')).toBe(0);
    // The record removed: its marks go with it (Undo brings the stored record, unmarked).
    await userEvent.click(q('[data-action="record-remove"][data-id="aaaaaaaa"]')!);
    await waitFor(() => expect(barText()).not.toContain(FIX_FIRST));
    await userEvent.click(q('[data-action="record-undo"][data-id="aaaaaaaa"]')!);
    expect(barText()).not.toContain(FIX_FIRST);
    cleanup();

    // A bare share token that isn't one.
    const third = serve({ id: FAMILY_SETTINGS, panel: familyPanel });
    await show({ id: FAMILY_SETTINGS });
    await userEvent.type(screen.getByRole('textbox', { name: 'Add listed shares' }), 'bad');
    await waitFor(() => expect(barText()).toContain(FIX_FIRST));
    await userEvent.click(saveBtn());
    expect(third.count('PUT', '/settings')).toBe(0);
  });

  it("an editor's bad text blocks Save; Discard remounts the editors", async () => {
    const withJson: SettingsPanel = {
      ...sambaClean,
      options: [...sambaClean.options, { key: 'extra', label: 'Extra config', type: 'table', section: 'General', applies: 'restart', effect: 'restart', default_display: '' }],
    };
    const { count } = serve({ panel: withJson });
    await show();
    const box = q('[data-opt="extra"]')!;
    const area = within(box).getByRole('textbox');
    await userEvent.type(area, '{{"a": 1,');
    await waitFor(() => expect(box).toHaveTextContent('Not valid JSON'));
    await userEvent.type(workgroup(), 'X');
    expect(barText()).toContain(FIX_FIRST);
    await userEvent.click(saveBtn());
    expect(count('PUT', '/settings')).toBe(0);
    await userEvent.click(q('[data-action="discard"]')!);
    await waitFor(() => expect(within(q('[data-opt="extra"]')!).getByRole('textbox')).toHaveValue(''));
    expect(q('[data-opt="extra"]')).not.toHaveTextContent('Not valid JSON');
    expect(barText()).not.toContain(FIX_FIRST);
  });

  it('records: Add waits for a save and after a pending remove at the max; the name hint is no alert', async () => {
    const letters = 'abcdefghijklmnop';
    const items: RecordView[] = [];
    for (let i = 0; i < 16; i++) {
      const rid = 's' + letters[i]!.repeat(7);
      items.push({
        id: rid, position: i + 1, title: 'S' + i, served: true, secrets: {}, mounts: {},
        values: { name: 'S' + i, readers: ['family_adults'] }, group_ids: { readers: { family_adults: 3 } },
      } as RecordView);
    }
    serve({ panel: { ...sambaClean, records: { shares: { rev: 'r9', items } } } });
    await show();
    const add = () => q('[data-action="record-add"]') as HTMLButtonElement;
    expect(add()).toBeDisabled();
    expect(q('[data-opt="shares"]')).toHaveTextContent('At most 16 shares.');
    await userEvent.click(q('[data-action="record-remove"][data-id="saaaaaaa"]')!);
    // The Hub counts stored records: Add stays off until the save (ruling R21).
    expect(add()).toBeDisabled();
    cleanup();

    const hold = deferred<Response>();
    serve({ puts: [() => hold.p] });
    await show();
    await userEvent.click(add());
    const card = await find('[data-record="nnnnnnnn"]');
    const need = card.querySelector('[data-record-need]')!;
    expect(need).toHaveTextContent('Give the share a name.');
    expect(need).not.toHaveAttribute('role');
    expect(card.querySelector('[role="alert"]:not([hidden])')).toBeNull();
    await userEvent.type(workgroup(), 'X');
    await userEvent.click(saveBtn());
    // While the save runs: no add.
    await waitFor(() => expect(barText()).toContain('Saving — a reload can take up to 10 seconds…'));
    expect(add()).toBeDisabled();
    await act(async () => hold.resolve(json(saved())));
  });

  it('impersonating: the tab reads; every write is off; the reason once per option', async () => {
    serve({ session: makeSession({ impersonation: IMPERSONATING }) });
    await show();
    await screen.findAllByText(READ_ONLY_REASON);
    for (const a of ['save', 'discard', 'retry', 'secret-replace', 'secret-generate', 'secret-clear', 'record-add', 'use-default', 'row-add', 'port-reset']) {
      const all = Array.from(document.querySelectorAll<HTMLButtonElement>(`[data-action="${a}"]`));
      // Each is drawn (a selector that matches nothing would pass unseen).
      expect(all.length, a).toBeGreaterThan(0);
      for (const b of all) {
        expect(b, a).toBeDisabled();
        expect(b, a).toHaveAttribute('title', READ_ONLY_REASON);
      }
    }
    expect(workgroup()).toBeDisabled();
    // Said once per option: its buttons point at that one line.
    const box = q('[data-opt="admin_pw"]')!;
    const said = Array.from(box.querySelectorAll('*')).filter((e) => e.children.length === 0 && e.textContent === READ_ONLY_REASON);
    expect(said).toHaveLength(1);
    const replace = within(box).getByRole('button', { name: 'Replace' });
    expect(replace).toHaveAccessibleDescription(READ_ONLY_REASON);
    expect(replace.getAttribute('aria-describedby')).toBe(said[0]!.id);
  });
});
