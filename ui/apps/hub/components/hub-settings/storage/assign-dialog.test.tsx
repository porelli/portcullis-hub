/**
 * Plan 7c Task 5: <AssignDialog> through <FolderDialogsProvider> (was
 * web/folders.js openAssign / previewAssign / applyPlan; the mockup's
 * op_frames). Review Focus 1: an edit drops the plan, a stale preview is
 * ignored, Apply sends exactly the uses on screen. Review Focus 2: the
 * dialog can't close while the apply runs; the progress line counts.
 * Review Focus 3: a refused apply offers Preview again; a failed op keeps
 * its snapshot, hint and output and never reads as a success.
 *
 * The clock is fake (the 400 ms debounce, the 1000 ms poll).
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { onSessionLost, resetSessionStateForTests, type AssignPlan, type OpRecord } from '@portcullis/api';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { OP_FAILED_READS, OP_GONE_READS } from '../../../lib/hub-settings/storage/queries';
import { LOADING_PREVIEW, NOTHING_CHANGES, PREVIEW_DEBOUNCE_MS, UNFOLLOWED, progressText } from './assign-dialog';
import { readErrorText } from './folder-apply';
import { FolderDialogsProvider, useFolderAssign, type AssignResult, type AssignSpec } from './folder-dialogs';
import {
  ACCEPTED,
  IMP_REFUSAL,
  refused403,
  MEALIE_SPEC,
  SNAPSHOT,
  assignFolder,
  assignPlan,
  assignRecord,
  renderStorage,
  serveStorage,
  type Sent,
} from './test-helpers';

beforeEach(() => {
  stubWide(true);
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true, writable: true });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  // Testing Library's async helpers move fake clocks only through a global `jest`.
  vi.stubGlobal('jest', { advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(ms) });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Move the clock by ms, then let the fetches and their answers run. */
async function advance(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  for (let i = 0; i < 20; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  const p = new Promise<T>((r) => (resolve = r));
  return { p, resolve };
}

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const box = () => q('#folder-modal-box');
const applyBtn = () => q<HTMLButtonElement>('[data-fd-apply]')!;
const sub = (k: string) => q<HTMLInputElement>(`[data-fd-auses="${k}"] [data-fd-asub]`)!;
const write = (k: string) => q<HTMLInputElement>(`[data-fd-auses="${k}"] [data-fd-awrite]`);
const closers = () => [...document.querySelectorAll<HTMLButtonElement>('#folder-modal-box [data-fd-close]')];
const posts = (sent: Sent[], what: 'preview' | 'apply') => sent.filter((s) => s.method === 'POST' && s.path === `/api/folders/family-photos/assign/${what}`);

/** A click outside the dialog as a browser sends it. */
async function clickOutside() {
  fireEvent.pointerDown(document.body);
  fireEvent.mouseDown(document.body);
  fireEvent.pointerUp(document.body);
  fireEvent.mouseUp(document.body);
  fireEvent.click(document.body);
  await advance();
}

function Opener({ specs, results }: { specs: AssignSpec[]; results: AssignResult[] }) {
  const assign = useFolderAssign();
  return (
    <>
      {specs.map((s, i) => (
        <button key={i} type="button" data-open={i} onClick={() => void assign(s).then((r) => results.push(r))}>
          open {i}
        </button>
      ))}
    </>
  );
}

interface Opts {
  preview?: (n: number, body: unknown) => Response | Promise<Response>;
  apply?: (n: number) => Response | Promise<Response>;
  op?: (n: number) => OpRecord | Response;
  impersonating?: boolean;
}

/** The provider with an opener of spec (and the second spec, a plain assignment of family-photos). */
async function open(o: Opts = {}, spec: AssignSpec = MEALIE_SPEC) {
  const n = { preview: 0, apply: 0, op: 0 };
  const sent = serveStorage(
    {
      'POST /api/folders/family-photos/assign/preview': async (req) => o.preview?.(n.preview++, await req.clone().json()) ?? json(assignPlan()),
      'POST /api/folders/family-photos/assign/apply': () => o.apply?.(n.apply++) ?? json(ACCEPTED, 202),
      'GET /api/folders/family-photos/op': () => {
        const r = o.op?.(n.op++) ?? assignRecord({ running: false, ok: true });
        return r instanceof Response ? r : json(r);
      },
    },
    { folders: [assignFolder()], impersonating: o.impersonating }
  );
  const results: AssignResult[] = [];
  const r = renderStorage(
    <FolderDialogsProvider>
      <Opener specs={[spec, { folder: 'family-photos' }]} results={results} />
    </FolderDialogsProvider>
  );
  await advance();
  await advance();
  fireEvent.click(q('[data-open="0"]')!);
  await advance();
  return { ...r, sent, results, n };
}

describe('<AssignDialog>', () => {
  it('preview on open, uses and plan', async () => {
    const first = deferred<Response>();
    const { sent, baseElement } = await open({ preview: (n) => (n === 0 ? first.p : json(assignPlan())) });
    const dlg = screen.getByRole('dialog', { name: 'Assign Mealie to Family photos' });
    expect(dlg).toBe(box());
    expect(dlg.textContent).toContain('family-photos · /srv/photos');
    // The uses: the folder's two, then Mealie's added one, each with its subfolder.
    const rows = [...dlg.querySelectorAll('[data-fd-auses]')];
    expect(rows.map((r) => r.getAttribute('data-fd-auses'))).toEqual(['immich/library', 'nextcloud-family/external_storage', 'mealie/images']);
    expect(rows.map((r) => r.querySelector('code')!.textContent)).toEqual(['immich', 'nextcloud-family', 'mealie']);
    expect(rows[2]!.textContent).toContain('mealie → images');
    expect(sub('immich/library').value).toBe('');
    expect(sub('nextcloud-family/external_storage').value).toBe('phones');
    expect(sub('mealie/images').value).toBe('recipes');
    expect(sub('mealie/images').placeholder).toBe('subfolder (optional)');
    // Loading: no plan, Apply disabled.
    expect(q('[data-fd-plan]')!.textContent).toContain(LOADING_PREVIEW);
    expect(applyBtn().disabled).toBe(true);
    // One preview, with the merged uses.
    expect(posts(sent, 'preview').map((s) => s.body)).toEqual([
      {
        uses: [
          { instance: 'immich', key: 'library' },
          { instance: 'nextcloud-family', key: 'external_storage', subpath: 'phones' },
          { instance: 'mealie', key: 'images', subpath: 'recipes' },
        ],
      },
    ]);

    first.resolve(json(assignPlan()));
    await advance();
    const plan = q('[data-fd-plan]')!;
    expect(plan.textContent).not.toContain(LOADING_PREVIEW);
    expect(plan.textContent).toContain('1,284 entries under /srv/photos get group 60001, setgid on folders and a default ACL.');
    expect(plan.textContent).toContain('Mealie is added read-only on subfolder recipes.');
    expect(plan.querySelector('[data-fd-downtime]')!.textContent).toBe('Downtime: immich, mealie stopped for about 40 s, then started.');
    expect(plan.textContent).toContain(NOTHING_CHANGES);
    // allow writing: only for the use the plan calls undeclared.
    expect(write('mealie/images')).not.toBeNull();
    expect(write('mealie/images')!.checked).toBe(false);
    expect(write('immich/library')).toBeNull();
    // The footer: the note, Cancel, Apply (now enabled).
    const actions = q('[data-fd-actions]')!;
    expect(actions.textContent).toContain('Opened from Mealie’s Settings: Images → Shared folder.');
    expect([...actions.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Cancel', 'Apply']);
    expect(applyBtn().disabled).toBe(false);
    expect(actions.contains(applyBtn())).toBe(true);
    expect(q('[data-fd-op]')!.textContent).toBe('');
    expect(posts(sent, 'apply')).toHaveLength(0);
    vi.useRealTimers();
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // Impersonating (R36: the Hub refuses every POST): the dialog opens and
    // sends nothing; the plan slot says why; the uses and Apply are off.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    const imp = await open({ impersonating: true }, { folder: 'family-photos' });
    await advance(PREVIEW_DEBOUNCE_MS * 3);
    expect(screen.getByRole('dialog', { name: 'Assign shared folder Family photos' })).toBeTruthy();
    expect(posts(imp.sent, 'preview')).toHaveLength(0);
    expect(q('[data-fd-plan] [data-fd-readonly]')!.textContent).toBe(READ_ONLY_REASON);
    expect(q('[data-fd-plan]')!.textContent).not.toContain(LOADING_PREVIEW);
    expect(sub('immich/library').disabled).toBe(true);
    expect(applyBtn().disabled).toBe(true);
    expect(q('[data-fd-actions]')!.textContent).toContain(READ_ONLY_REASON);
    expect(q('[data-fd-actions]')!.textContent).not.toContain('Opened from');
    fireEvent.click(applyBtn());
    await advance();
    expect(posts(imp.sent, 'apply')).toHaveLength(0);
    expect(imp.sent.filter((s) => s.method !== 'GET')).toEqual([]);
  });

  it('an edit drops the plan; a stale preview is ignored', async () => {
    const answers = [deferred<Response>(), deferred<Response>(), deferred<Response>()];
    const { sent } = await open({ preview: (n) => answers[n]!.p });
    expect(posts(sent, 'preview')).toHaveLength(1);

    // An edit while the first preview is in flight: a new one 400 ms after the last edit.
    fireEvent.change(sub('mealie/images'), { target: { value: '/recipes/2026/' } });
    await advance(PREVIEW_DEBOUNCE_MS - 1);
    expect(posts(sent, 'preview')).toHaveLength(1);
    await advance(1);
    expect(posts(sent, 'preview')).toHaveLength(2);
    // The subfolder is sent cleaned.
    expect((posts(sent, 'preview')[1]!.body as { uses: unknown[] }).uses[2]).toEqual({ instance: 'mealie', key: 'images', subpath: 'recipes/2026' });

    // The second answers first: its plan shows, Apply is enabled.
    answers[1]!.resolve(json(assignPlan({ plan_hash: 'hash-2', lines: ['Second plan.'] })));
    await advance();
    expect(q('[data-fd-plan]')!.textContent).toContain('Second plan.');
    expect(applyBtn().disabled).toBe(false);
    // The first answers last: ignored.
    answers[0]!.resolve(json(assignPlan({ plan_hash: 'hash-1', lines: ['First plan.'] })));
    await advance();
    expect(q('[data-fd-plan]')!.textContent).toContain('Second plan.');
    expect(q('[data-fd-plan]')!.textContent).not.toContain('First plan.');

    // allow writing: the plan goes at once, Apply is disabled until the next answer.
    fireEvent.click(write('mealie/images')!);
    expect(write('mealie/images')!.checked).toBe(true);
    expect(applyBtn().disabled).toBe(true);
    expect(q('[data-fd-plan]')!.textContent).not.toContain('Second plan.');
    expect(q('[data-fd-plan]')!.textContent).toContain(LOADING_PREVIEW);
    // Apply does nothing without a plan.
    fireEvent.click(applyBtn());
    await advance(PREVIEW_DEBOUNCE_MS);
    expect(posts(sent, 'apply')).toHaveLength(0);
    expect(posts(sent, 'preview')).toHaveLength(3);
    answers[2]!.resolve(json(assignPlan({ plan_hash: 'hash-3', lines: ['Third plan.'] })));
    await advance();
    expect(q('[data-fd-plan]')!.textContent).toContain('Third plan.');
    expect(applyBtn().disabled).toBe(false);

    // Apply sends that plan's hash with exactly the uses on screen.
    fireEvent.click(applyBtn());
    await advance();
    expect(posts(sent, 'apply').map((s) => s.body)).toEqual([
      {
        plan_hash: 'hash-3',
        uses: [
          { instance: 'immich', key: 'library' },
          { instance: 'nextcloud-family', key: 'external_storage', subpath: 'phones' },
          { instance: 'mealie', key: 'images', subpath: 'recipes/2026', write: true },
        ],
      },
    ]);
    expect(posts(sent, 'apply')[0]!.body).toEqual({ plan_hash: 'hash-3', uses: (posts(sent, 'preview')[2]!.body as { uses: unknown }).uses });
  });

  it('apply runs in the dialog; it can’t close until the op ends', async () => {
    const { sent, results, n, client } = await open({
      op: (i) =>
        i < 3
          ? assignRecord()
          : assignRecord({ running: false, ok: true, result: { entries: '1284', add: '1', remove: '0', snapshot: SNAPSHOT } }),
    });
    await advance();
    fireEvent.click(applyBtn());
    await advance();
    expect(posts(sent, 'apply')).toHaveLength(1);
    // Busy: the progress line, the inputs and every close disabled.
    const progress = q('[data-fd-op] [data-fd-progress]')!;
    expect(progress.getAttribute('role')).toBe('status');
    expect(progress.textContent).toBe(progressText(0));
    expect(progressText(18)).toBe('Applying… 18 s: stopping the apps, saving the permissions snapshot, applying and verifying.');
    for (const i of document.querySelectorAll<HTMLInputElement>('#folder-modal-box input')) expect(i.disabled).toBe(true);
    expect(applyBtn().disabled).toBe(true);
    expect(closers()).toHaveLength(2);
    for (const b of closers()) expect(b.disabled).toBe(true);
    expect(q('[data-fd-plan]')!.textContent).not.toContain(NOTHING_CHANGES);

    // Esc, a click outside, ✕ and Close: nothing closes it.
    fireEvent.keyDown(box()!, { key: 'Escape' });
    await clickOutside();
    for (const b of closers()) fireEvent.click(b);
    await advance();
    expect(box()).not.toBeNull();
    expect(results).toEqual([]);
    // Another assignment doesn't open while it runs.
    fireEvent.click(q('[data-open="1"]')!);
    await advance();
    expect(results).toEqual([{ applied: false }]);
    expect(screen.getByRole('dialog', { name: 'Assign Mealie to Family photos' })).toBeTruthy();

    // The progress counts, the op polled every second.
    await advance(1000);
    expect(q('[data-fd-progress]')!.textContent).toBe(progressText(1));
    await advance(1000);
    expect(q('[data-fd-progress]')!.textContent).toBe(progressText(2));
    expect(q('[data-fd-result]')).toBeNull();
    await advance(1000);
    await advance();
    expect(n.op).toBe(4);

    // The end: the ok result with its snapshot, Apply hidden, Close enabled.
    const res = q('[data-fd-op] [data-fd-result]')!;
    expect(res.getAttribute('data-fd-result')).toBe('ok');
    expect(res.textContent).toBe(`Verified: 0 entries differ. 1,284 entries changed, 1 use added, 0 removed. Snapshot ${SNAPSHOT} can undo it.`);
    expect(q('[data-fd-progress]')).toBeNull();
    expect(q('[data-fd-apply]')).toBeNull();
    // An ok result offers Close only: no Preview again.
    expect(q('[data-fd-repreview]')).toBeNull();
    expect([...q('[data-fd-actions]')!.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Close']);
    for (const b of closers()) expect(b.disabled).toBe(false);
    for (const i of document.querySelectorAll<HTMLInputElement>('#folder-modal-box input')) expect(i.disabled).toBe(true);
    // No more polls once it ended.
    await advance(3000);
    expect(n.op).toBe(4);

    // The result stays until closed; closed, it resolves applied and the folder lists are read again.
    const close = closers().find((b) => b.textContent === 'Close')!;
    fireEvent.click(close);
    await advance();
    expect(box()).toBeNull();
    expect(results).toEqual([{ applied: false }, { applied: true }]);
    expect(client.getQueryState(['folders'])!.isInvalidated).toBe(true);
  });

  it('refused apply offers Preview again; failed op keeps the snapshot and the output', async () => {
    const plans: AssignPlan[] = [assignPlan(), assignPlan({ plan_hash: 'hash-2', lines: ['Fresh plan.'] })];
    const third = deferred<Response>();
    const { sent, results, baseElement, n } = await open({
      preview: (i) => (i < 2 ? json(plans[i]) : third.p),
      apply: (i) => (i === 0 ? json({ error: 'The folder changed since the preview: preview again.' }, 409) : json(ACCEPTED, 202)),
      op: () =>
        assignRecord({
          running: false,
          ok: false,
          error: 'setfacl: /srv/photos/2019: Operation not supported',
          rolled_back: true,
          hint: 'The filesystem has no ACLs: mount it with acl.',
          output: 'setfacl -R -m d:g:60001:rwx /srv/photos\nsetfacl: /srv/photos/2019: Operation not supported',
          result: { snapshot: SNAPSHOT },
        }),
    });
    await advance();
    fireEvent.click(applyBtn());
    await advance();
    // Refused: nothing ran. The refusal inline, the inputs editable, Apply disabled, Preview again.
    const op = q('[data-fd-op]')!;
    expect(op.querySelector('[role="alert"]')!.textContent).toBe('The folder changed since the preview: preview again.');
    expect(q('[data-fd-result]')).toBeNull();
    expect(q('[data-fd-progress]')).toBeNull();
    for (const i of document.querySelectorAll<HTMLInputElement>('#folder-modal-box input')) expect(i.disabled).toBe(false);
    expect(applyBtn().disabled).toBe(true);
    for (const b of closers()) expect(b.disabled).toBe(false);
    const again = op.querySelector<HTMLButtonElement>('[data-fd-repreview]')!;
    expect(again.textContent).toBe('Preview again');
    // Never a silent retry.
    await advance(5000);
    expect(posts(sent, 'apply')).toHaveLength(1);
    expect(posts(sent, 'preview')).toHaveLength(1);

    fireEvent.click(again);
    await advance();
    expect(posts(sent, 'preview')).toHaveLength(2);
    expect(q('[data-fd-repreview]')).toBeNull();
    expect(q('[data-fd-plan]')!.textContent).toContain('Fresh plan.');
    expect(applyBtn().disabled).toBe(false);
    fireEvent.click(applyBtn());
    await advance();
    expect((posts(sent, 'apply')[1]!.body as { plan_hash: string }).plan_hash).toBe('hash-2');
    await advance(1000);
    await advance();

    // Failed: the danger note, the snapshot line, the hint, the output folded; no success words.
    const res = q('[data-fd-op] [data-fd-result]')!;
    expect(res.getAttribute('data-fd-result')).toBe('failed');
    expect(res.querySelector('[role="alert"]')!.textContent).toContain('apply failed: setfacl: /srv/photos/2019: Operation not supported. Rolled back.');
    expect(res.querySelector('[data-fd-snapshot]')!.textContent).toBe(`Permissions snapshot ${SNAPSHOT} was saved before anything changed.`);
    expect(res.textContent).toContain('The filesystem has no ACLs: mount it with acl.');
    expect(res.textContent).not.toContain('Verified');
    expect(res.querySelector('[role="status"]')).toBeNull();
    const out = res.querySelector('details')!;
    expect(out.open).toBe(false);
    expect(out.querySelector('summary')!.textContent).toBe('Output');
    expect(out.querySelector('pre')!.textContent).toContain('Operation not supported');
    expect(q('[data-fd-apply]')).toBeNull();
    for (const i of document.querySelectorAll<HTMLInputElement>('#folder-modal-box input')) expect(i.disabled).toBe(true);

    // A failed op offers Preview again in the footer, beside Close.
    const actions = q('[data-fd-actions]')!;
    expect([...actions.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Close', 'Preview again']);
    const after = actions.querySelector<HTMLButtonElement>('[data-fd-repreview]')!;
    const polls = n.op;
    fireEvent.click(after);
    await advance();
    // Back to the preview: a fresh preview POST, the uses editable, the result gone, no more polling.
    expect(posts(sent, 'preview')).toHaveLength(3);
    expect(posts(sent, 'preview')[2]!.body).toEqual(posts(sent, 'preview')[1]!.body);
    expect(q('[data-fd-result]')).toBeNull();
    expect(q('[data-fd-repreview]')).toBeNull();
    for (const i of document.querySelectorAll<HTMLInputElement>('#folder-modal-box input')) expect(i.disabled).toBe(false);
    // The spent plan doesn't enable Apply: it waits for the fresh answer.
    expect(q('[data-fd-plan]')!.textContent).toContain(LOADING_PREVIEW);
    expect(applyBtn().disabled).toBe(true);
    fireEvent.click(applyBtn());
    await advance(3000);
    expect(posts(sent, 'apply')).toHaveLength(2);
    expect(n.op).toBe(polls);
    third.resolve(json(assignPlan({ plan_hash: 'hash-3', lines: ['Third plan.'] })));
    await advance();
    expect(q('[data-fd-plan]')!.textContent).toContain('Third plan.');
    expect(applyBtn().disabled).toBe(false);
    vi.useRealTimers();
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);

    // An apply ran (it failed): closing resolves applied, so the setting is read again.
    fireEvent.click(closers().find((b) => b.textContent === 'Close')!);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(results).toEqual([{ applied: true }]);
  });

  it('a refused preview shows inline and Apply stays off', async () => {
    // The Hub's impersonation refusal as RefuseWhileImpersonated sends it (text, 403, the kind header).
    const { sent } = await open({ preview: () => refused403() });
    await advance();
    const alert = q('[data-fd-plan] [role="alert"]')!;
    expect(alert.textContent).toContain(IMP_REFUSAL);
    expect(q('[data-fd-plan]')!.textContent).not.toContain(LOADING_PREVIEW);
    expect(applyBtn().disabled).toBe(true);
    fireEvent.click(applyBtn());
    await advance(3000);
    expect(posts(sent, 'preview')).toHaveLength(1);
    expect(posts(sent, 'apply')).toHaveLength(0);
  });

  it('op reads that keep failing: the error under the progress line, then not busy with Preview again', async () => {
    const { results, n } = await open({ op: () => json({ error: 'the Hub is restarting' }, 500) });
    await advance();
    fireEvent.click(applyBtn());
    await advance();
    await advance();
    expect(n.op).toBe(1);
    // The read failed: said under the progress line; still busy, the poll keeps trying.
    expect(q('[data-fd-progress]')).not.toBeNull();
    expect(q('[data-fd-op] [data-fd-read-err]')!.textContent).toBe(readErrorText('the Hub is restarting'));
    for (const b of closers()) expect(b.disabled).toBe(true);
    // OP_FAILED_READS in a row (backing off): given up.
    for (let i = 0; i < 40 && n.op < OP_FAILED_READS; i++) await advance(1000);
    await advance();
    expect(n.op).toBe(OP_FAILED_READS);
    expect(q('[data-fd-progress]')).toBeNull();
    expect(q('[data-fd-read-err]')).toBeNull();
    expect(q('[data-fd-op] [role="alert"]')!.textContent).toBe(UNFOLLOWED);
    for (const b of closers()) expect(b.disabled).toBe(false);
    expect([...q('[data-fd-actions]')!.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Close', 'Preview again']);
    // Nothing polls any more.
    await advance(120_000);
    expect(n.op).toBe(OP_FAILED_READS);
    fireEvent.click(closers().find((b) => b.textContent === 'Close')!);
    await advance();
    expect(results).toEqual([{ applied: true }]);
  });

  it('a lost session or an op record that stays gone: not busy with Preview again', async () => {
    onSessionLost(() => {});
    const lost = await open({
      op: () => new Response('<html>sign in</html>', { status: 200, headers: { 'Content-Type': 'text/html' } }),
    });
    await advance();
    fireEvent.click(applyBtn());
    await advance();
    await advance();
    expect(lost.n.op).toBe(1);
    expect(q('[data-fd-progress]')).toBeNull();
    expect(q('[data-fd-op] [role="alert"]')!.textContent).toBe(UNFOLLOWED);
    expect(q('[data-fd-repreview]')).not.toBeNull();
    await advance(10_000);
    expect(lost.n.op).toBe(1);
    cleanup();
    // A lost session is final for the page: the next part is a fresh page.
    resetSessionStateForTests();

    // A 404 for OP_GONE_READS reads in a row (a Hub restart lost the record).
    const gone = await open({ op: () => json({ error: 'no operation' }, 404) });
    await advance();
    fireEvent.click(applyBtn());
    await advance();
    await advance(1000 * (OP_GONE_READS - 2));
    expect(q('[data-fd-progress]')).not.toBeNull();
    for (let i = 0; i < 5 && gone.n.op < OP_GONE_READS; i++) await advance(1000);
    await advance();
    expect(gone.n.op).toBe(OP_GONE_READS);
    expect(q('[data-fd-progress]')).toBeNull();
    expect(q('[data-fd-op] [role="alert"]')!.textContent).toBe(UNFOLLOWED);
    expect(q('[data-fd-repreview]')).not.toBeNull();
    await advance(10_000);
    expect(gone.n.op).toBe(OP_GONE_READS);
  });
});
