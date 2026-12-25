/**
 * Plan 7c Task 3: <FolderMenu> (a folder's ⋯; was the row's Re-check
 * identity…, Undo last fix… and Remove buttons): Undo only when the last
 * apply saved a snapshot, a red Remove… after a separator; a dropdown at
 * md and up, a bottom sheet with 44 px rows below.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { FolderMenu } from './folder-menu';
import { mockFolders, renderStorage, serveStorage } from './test-helpers';

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const [photos, media] = mockFolders() as [ReturnType<typeof mockFolders>[number], ReturnType<typeof mockFolders>[number]];

describe('<FolderMenu>', () => {
  it('menu items, Undo only with a snapshot', async () => {
    serveStorage();
    const onRecheck = vi.fn();
    const onUndo = vi.fn();
    const onRemove = vi.fn();
    const { baseElement } = renderStorage(
      <main>
        <FolderMenu folder={photos} onRecheck={onRecheck} onUndo={onUndo} onRemove={onRemove} />
      </main>
    );
    await userEvent.click(await screen.findByRole('button', { name: 'More actions for Family photos' }));
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((i) => i.textContent)).toEqual(['Re-check identity…', 'Undo last fix…', 'Remove…']);
    expect(items[0]!.getAttribute('data-fd-recheck')).toBe('family-photos');
    expect(items[1]!.getAttribute('data-fd-undo')).toBe('family-photos');
    expect(items[2]!.getAttribute('data-fd-remove')).toBe('family-photos');
    expect(items[2]!.className).toContain('text-danger-text');
    const menu = items[0]!.closest<HTMLElement>('[role="menu"]')!;
    expect(menu.querySelectorAll('[role="separator"]')).toHaveLength(1);
    expect((await axe(menu, AXE_RULES)).violations).toEqual([]);
    expect((await axe(baseElement.querySelector('main')!, AXE_RULES)).violations).toEqual([]);
    await userEvent.click(items[0]!);
    expect(onRecheck).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: 'More actions for Family photos' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Undo last fix…' }));
    expect(onUndo).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: 'More actions for Family photos' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Remove…' }));
    expect(onRemove).toHaveBeenCalledTimes(1);
    cleanup();

    // No snapshot in the last apply: no Undo.
    serveStorage();
    renderStorage(<FolderMenu folder={media} onRecheck={onRecheck} onUndo={onUndo} onRemove={onRemove} />);
    await userEvent.click(await screen.findByRole('button', { name: 'More actions for Media' }));
    expect((await screen.findAllByRole('menuitem')).map((i) => i.textContent)).toEqual(['Re-check identity…', 'Remove…']);
    expect(document.querySelector('[data-fd-undo]')).toBeNull();
    cleanup();

    // Below md: a bottom sheet, 44 px rows, the same hooks.
    stubWide(false);
    serveStorage();
    renderStorage(<FolderMenu folder={photos} onRecheck={onRecheck} onUndo={onUndo} onRemove={onRemove} />);
    await userEvent.click(await screen.findByRole('button', { name: 'More actions for Family photos' }));
    const sheet = await screen.findByRole('dialog', { name: 'Family photos' });
    const buttons = [...sheet.querySelectorAll<HTMLElement>('[data-fd-recheck], [data-fd-undo], [data-fd-remove]')];
    expect(buttons.map((b) => b.textContent)).toEqual(['Re-check identity…', 'Undo last fix…', 'Remove…']);
    for (const b of buttons) expect(b.className).toContain('min-h-[var(--pc-touch)]');
    expect(sheet.querySelector('[data-fd-recheck="family-photos"]')).not.toBeNull();
    expect(sheet.querySelector('[data-fd-undo="family-photos"]')).not.toBeNull();
    expect(sheet.querySelector('[data-fd-remove="family-photos"]')!.className).toContain('text-danger-text');
    expect((await axe(sheet, AXE_RULES)).violations).toEqual([]);
    await userEvent.click(within(sheet).getByRole('button', { name: 'Remove…' }));
    expect(onRemove).toHaveBeenCalledTimes(2);
  });

  it('impersonation: Re-check, Undo and Remove are off with the reason', async () => {
    // R36: Re-check's and Undo's previews are POSTs the Hub refuses while impersonating.
    serveStorage({}, { impersonating: true });
    const onRecheck = vi.fn();
    const onUndo = vi.fn();
    const onRemove = vi.fn();
    const { unmount } = renderStorage(<FolderMenu folder={photos} onRecheck={onRecheck} onUndo={onUndo} onRemove={onRemove} />);
    await userEvent.click(await screen.findByRole('button', { name: 'More actions for Family photos' }));
    await screen.findAllByRole('menuitem');
    for (const hook of ['data-fd-recheck', 'data-fd-undo', 'data-fd-remove']) {
      const item = document.querySelector(`[${hook}]`)!;
      await vi.waitFor(() => expect(item).toHaveAttribute('aria-disabled', 'true'));
      expect(item.textContent).toContain(READ_ONLY_REASON);
      await userEvent.click(item);
    }
    expect(onRecheck).not.toHaveBeenCalled();
    expect(onUndo).not.toHaveBeenCalled();
    expect(onRemove).not.toHaveBeenCalled();
    unmount();

    // The phone's sheet: the same three, each a disabled write with the reason.
    stubWide(false);
    serveStorage({}, { impersonating: true });
    renderStorage(<FolderMenu folder={photos} onRecheck={onRecheck} onUndo={onUndo} onRemove={onRemove} />);
    await userEvent.click(await screen.findByRole('button', { name: 'More actions for Family photos' }));
    const sheet = await screen.findByRole('dialog', { name: 'Family photos' });
    for (const name of ['Re-check identity…', 'Undo last fix…', 'Remove…']) {
      const b = within(sheet).getByRole('button', { name });
      await vi.waitFor(() => expect(b).toBeDisabled());
      expect(b.closest('[data-write-blocked]')!.textContent).toContain(READ_ONLY_REASON);
    }
    expect(onRecheck).not.toHaveBeenCalled();
    expect(onUndo).not.toHaveBeenCalled();
  });
});
