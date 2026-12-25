/**
 * Plan 7c Task 5: <FolderDialog> (the old #folder-modal-box) and the
 * provider's one dialog at a time: the ✕ and Close (data-fd-close), Esc
 * and a click outside close it unless busy; opening another closes the
 * current one; an unknown folder opens nothing and toasts nothing.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { FolderDialog } from './folder-dialog';
import { FolderDialogsProvider, useFolderAssign, type AssignResult, type AssignSpec } from './folder-dialogs';
import { assignFolder, assignPlan, folder, renderStorage, serveStorage } from './test-helpers';

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const box = () => document.querySelector<HTMLElement>('#folder-modal-box');
/** A click outside the dialog as a browser sends it (Radix handles it at the click, a microtask later). */
async function clickOutside() {
  fireEvent.pointerDown(document.body);
  fireEvent.mouseDown(document.body);
  fireEvent.pointerUp(document.body);
  fireEvent.mouseUp(document.body);
  fireEvent.click(document.body);
  await act(async () => {
    await Promise.resolve();
  });
}
const closers = () => [...document.querySelectorAll<HTMLButtonElement>('#folder-modal-box [data-fd-close]')];

/** The frame, its busy flag set from the test (no remount: rerender would drop the providers). */
const busyStore = { busy: false, subs: new Set<() => void>() };
const setBusy = (b: boolean) => {
  busyStore.busy = b;
  for (const f of busyStore.subs) f();
};
const subscribe = (f: () => void) => {
  busyStore.subs.add(f);
  return () => {
    busyStore.subs.delete(f);
  };
};
function Frame({ onClose }: { onClose: () => void }) {
  const busy = React.useSyncExternalStore(subscribe, () => busyStore.busy);
  return (
    <FolderDialog title="Assign shared folder Family photos" sub="family-photos · /srv/photos" busy={busy} onClose={onClose} closeLabel="Cancel">
      <p>Body</p>
    </FolderDialog>
  );
}

/** Opens specs from buttons; each result lands in results. */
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

describe('<FolderDialog>', () => {
  it('the scrolling body is keyboard-reachable, after Close in the focus order', async () => {
    serveStorage();
    renderStorage(<Frame onClose={vi.fn()} />);
    await screen.findByRole('dialog', { name: 'Assign shared folder Family photos' });
    // A long plan or a result with every input disabled still scrolls from the keyboard
    // (axe scrollable-region-focusable on a phone, the e2e suite's undo and assign dialogs).
    const body = box()!.querySelector<HTMLElement>('[data-fd-body]')!;
    expect(body.tabIndex).toBe(0);
    expect(body.getAttribute('role')).toBe('region');
    expect(body.getAttribute('aria-label')).toBe('Details');
    expect(body.textContent).toBe('Body');
    // Close keeps the initial focus (the safe choice); the body comes before the footer.
    const [cancel] = closers();
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    expect(body.compareDocumentPosition(cancel!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('one dialog at a time; close buttons', async () => {
    serveStorage();
    const onClose = vi.fn();
    const { baseElement } = renderStorage(<Frame onClose={onClose} />);
    const dlg = await screen.findByRole('dialog', { name: 'Assign shared folder Family photos' });
    expect(dlg).toBe(box());
    expect(dlg.getAttribute('aria-modal')).toBe('true');
    expect(dlg.textContent).toContain('family-photos · /srv/photos');
    // The ✕ and Cancel carry data-fd-close; Cancel (the safe choice) has the focus.
    // In DOM order: the footer's Cancel, then the kit's ✕.
    const [cancel, x] = closers();
    expect(closers()).toHaveLength(2);
    expect(x!.textContent).toBe('Close');
    expect(cancel!.textContent).toBe('Cancel');
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    expect(dlg.querySelector('[data-fd-actions]')!.contains(cancel!)).toBe(true);
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);

    // Busy: Esc, a click outside, ✕ and Cancel do nothing; both are disabled.
    act(() => setBusy(true));
    expect(closers()).toHaveLength(2);
    for (const b of closers()) expect(b.disabled).toBe(true);
    // Radix listens for outside pointers from the tick after it mounts.
    await new Promise((r) => setTimeout(r, 10));
    fireEvent.keyDown(box()!, { key: 'Escape' });
    await clickOutside();
    for (const b of closers()) fireEvent.click(b);
    expect(onClose).not.toHaveBeenCalled();
    expect(box()).not.toBeNull();

    // Not busy: each closes it.
    act(() => setBusy(false));
    await new Promise((r) => setTimeout(r, 10));
    expect(onClose).toHaveBeenCalledTimes(0);
    fireEvent.keyDown(box()!, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    await clickOutside();
    expect(onClose).toHaveBeenCalledTimes(2);
    await userEvent.click(closers()[1]!);
    expect(onClose).toHaveBeenCalledTimes(3);
    await userEvent.click(closers()[0]!);
    expect(onClose).toHaveBeenCalledTimes(4);
    cleanup();

    // The provider: opening another closes the current one (resolved, nothing applied).
    const previews: string[] = [];
    serveStorage(
      {
        'POST /api/folders/family-photos/assign/preview': () => (previews.push('family-photos'), json(assignPlan())),
        'POST /api/folders/scans/assign/preview': () => (previews.push('scans'), json(assignPlan({ folder: 'scans', uses: [] }))),
      },
      { folders: [assignFolder(), folder({ id: 'scans', name: 'Scans', path: '/srv/scans' })] }
    );
    const results: AssignResult[] = [];
    renderStorage(
      <FolderDialogsProvider>
        <Opener specs={[{ folder: 'family-photos' }, { folder: 'scans' }, { folder: 'nope' }]} results={results} />
      </FolderDialogsProvider>
    );
    await userEvent.click(await screen.findByRole('button', { name: 'open 0' }));
    await screen.findByRole('dialog', { name: 'Assign shared folder Family photos' });
    fireEvent.click(document.querySelector('[data-open="1"]')!);
    await screen.findByRole('dialog', { name: 'Assign shared folder Scans' });
    expect(screen.queryAllByRole('dialog')).toHaveLength(1);
    expect(results).toEqual([{ applied: false }]);
    await waitFor(() => expect(previews).toEqual(['family-photos', 'scans']));
    expect(document.querySelector('#folder-modal-box')!.textContent).toContain('No app will use this folder.');

    // An unknown folder: nothing opens (the current one stays), nothing toasts.
    fireEvent.click(document.querySelector('[data-open="2"]')!);
    await waitFor(() => expect(results).toHaveLength(2));
    expect(results[1]).toEqual({ applied: false, missing: true });
    expect(screen.getByRole('dialog', { name: 'Assign shared folder Scans' })).toBeTruthy();
    expect(document.querySelector('[data-sonner-toast]')).toBeNull();

    // Cancel resolves it.
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(results).toHaveLength(3));
    expect(results[2]).toEqual({ applied: false });
    expect(box()).toBeNull();
  });
});
