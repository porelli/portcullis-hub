/**
 * Plan 7c Task 6: <UndoDialog> through <FolderDialogsProvider> (was
 * web/folders.js openUndo / applyPlan; the mockup's "Undo last fix, done").
 * The apply runs as the assignment's (Task 5): busy, the progress line,
 * <OpOutcome>, a 409 or a failed op → Preview again.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import type { OpRecord } from '@portcullis/api';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { stubWide } from '../../../test/test-render';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { useFolders } from '../../../lib/hub-settings/storage/queries';
import { FolderDialogsProvider, useFolderDialogs } from './folder-dialogs';
import { progressText } from './assign-dialog';
import {
  SNAPSHOT,
  UNDO_ACCEPTED,
  UNDO_SNAPSHOT,
  IMP_REFUSAL,
  advance,
  refused403,
  axeReal,
  fakeClock,
  renderStorage,
  serveStorage,
  undoFolder,
  undoPlan,
  undoRecord,
  type Sent,
} from './test-helpers';

beforeEach(() => {
  stubWide(true);
  fakeClock();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const applyBtn = () => q<HTMLButtonElement>('#folder-modal-box [data-fd-apply]');
const posts = (sent: Sent[], what: 'preview' | 'apply') => sent.filter((s) => s.method === 'POST' && s.path === `/api/folders/family-photos/undo/${what}`);

/** The Storage card's side: the list read, then the ⋯ menu's Undo last fix…. */
function Opener() {
  const folders = useFolders();
  const d = useFolderDialogs();
  return (
    <button type="button" data-open="" disabled={!folders.data} onClick={() => d.undo('family-photos')}>
      undo
    </button>
  );
}

interface Opts {
  preview?: (n: number) => Response | Promise<Response>;
  apply?: (n: number) => Response | Promise<Response>;
  op?: (n: number) => OpRecord;
  impersonating?: boolean;
}

async function open(o: Opts = {}) {
  const n = { preview: 0, apply: 0, op: 0 };
  const sent = serveStorage(
    {
      'POST /api/folders/family-photos/undo/preview': () => o.preview?.(n.preview++) ?? json(undoPlan()),
      'POST /api/folders/family-photos/undo/apply': () => o.apply?.(n.apply++) ?? json(UNDO_ACCEPTED, 202),
      'GET /api/folders/family-photos/op': () => json(o.op?.(n.op++) ?? undoRecord({ running: false, ok: true })),
    },
    { folders: [undoFolder()], impersonating: o.impersonating }
  );
  const r = renderStorage(
    <FolderDialogsProvider>
      <Opener />
    </FolderDialogsProvider>
  );
  await advance();
  await advance(100);
  fireEvent.click(q('[data-open]')!);
  await advance();
  return { ...r, sent, n };
}

const DONE = undoRecord({
  running: false,
  ok: true,
  result: { entries: '1284', changed_since: '3', undo_snapshot: UNDO_SNAPSHOT },
});

describe('<UndoDialog>', () => {
  it('preview, apply in place, the undone words', async () => {
    const { sent, baseElement } = await open({ op: (k) => (k < 1 ? undoRecord() : DONE) });
    const dlg = screen.getByRole('dialog', { name: 'Undo the last fix of Family photos' });
    expect(dlg.id).toBe('folder-modal-box');
    expect(dlg.textContent).toContain('family-photos · /srv/photos');
    expect(dlg.textContent).toContain('Nothing changes until you click Apply.');
    expect(dlg.textContent).toContain(`From snapshot ${SNAPSHOT} (the apply of 22 Dec, 12:04).`);
    // The preview: its empty body (R9), its plan and its snapshot.
    expect(posts(sent, 'preview').map((s) => s.body)).toEqual([{}]);
    const plan = q('[data-fd-plan]')!;
    expect(plan.textContent).toContain('recorded 1,284 entries.');
    expect(plan.textContent).toContain(`Snapshot: ${SNAPSHOT}`);
    expect(plan.textContent).toContain('No app is stopped.');
    // Cancel has the focus (the safe choice).
    expect(document.activeElement?.textContent).toBe('Cancel');
    expect(await axeReal(baseElement)).toEqual([]);

    expect(applyBtn()).toBeEnabled();
    fireEvent.click(applyBtn()!);
    await advance();
    expect(posts(sent, 'apply').map((s) => s.body)).toEqual([{ plan_hash: 'undo-1' }]);
    // It runs in the dialog, which can't close.
    expect(q('[data-fd-progress]')!.textContent).toBe(progressText(0));
    expect(dlg.getAttribute('aria-busy')).toBe('true');
    fireEvent.keyDown(dlg, { key: 'Escape' });
    await advance();
    expect(screen.getByRole('dialog')).toBe(dlg);
    await advance(1000);
    await advance(1000);
    const ok = q('[data-fd-result="ok"]')!;
    expect(ok.textContent).toBe(
      `Undone: 1,284 entries are back as they were before the fix; 3 changed since the fix and were left alone. Safety copy: ${UNDO_SNAPSHOT}.`
    );
    expect(applyBtn()).toBeNull();
    expect(q('[data-fd-progress]')).toBeNull();
    expect(await axeReal(baseElement)).toEqual([]);
    // The result stays until the admin closes it.
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' }).at(-1)!);
    await advance();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a 409 at apply offers Preview again; a failed undo too', async () => {
    const { sent } = await open({
      apply: (k) => (k === 0 ? json({ error: 'the setup changed since the preview' }, 409) : json(UNDO_ACCEPTED, 202)),
      op: () => undoRecord({ running: false, ok: false, error: 'setfacl: Operation not supported' }),
    });
    fireEvent.click(applyBtn()!);
    await advance();
    expect(screen.getByRole('alert').textContent).toContain('the setup changed since the preview');
    // Nothing silently retried: one apply, Apply off for the spent plan.
    expect(posts(sent, 'apply')).toHaveLength(1);
    expect(applyBtn()).toBeDisabled();
    fireEvent.click(q('[data-fd-repreview]')!);
    await advance();
    expect(posts(sent, 'preview')).toHaveLength(2);
    expect(applyBtn()).toBeEnabled();
    fireEvent.click(applyBtn()!);
    await advance(1000);
    await advance(1000);
    expect(q('[data-fd-result="failed"]')!.textContent).toContain('setfacl: Operation not supported');
    fireEvent.click(q('[data-fd-repreview]')!);
    await advance();
    expect(posts(sent, 'preview')).toHaveLength(3);
    expect(applyBtn()).toBeEnabled();
  });

  it('impersonating: opened anyway, it sends nothing and says why; Apply is off', async () => {
    // R36: the preview is a POST the Hub refuses (the ⋯ menu's Undo last fix… is off too).
    const { sent } = await open({ impersonating: true });
    await advance(1000);
    expect(posts(sent, 'preview')).toHaveLength(0);
    expect(q('[data-fd-plan] [data-fd-readonly]')!.textContent).toBe(READ_ONLY_REASON);
    expect(q('[data-fd-plan]')!.textContent).not.toContain(`Snapshot: ${SNAPSHOT}`);
    expect(applyBtn()).toBeDisabled();
    expect(sent.filter((s) => s.method !== 'GET')).toEqual([]);
  });

  it('a refused preview shows inline and Apply stays off', async () => {
    await open({ preview: () => json({ error: 'no apply snapshot' }, 404) });
    expect(q('[data-fd-plan] [role="alert"]')!.textContent).toBe('no apply snapshot');
    expect(applyBtn()).toBeDisabled();
    cleanup();
    // The Hub's impersonation refusal (403, kind impersonating) the same way.
    await open({ preview: () => refused403() });
    expect(q('[data-fd-plan] [role="alert"]')!.textContent).toContain(IMP_REFUSAL);
    expect(applyBtn()).toBeDisabled();
  });
});
