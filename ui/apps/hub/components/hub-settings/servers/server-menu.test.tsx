/**
 * Plan 7f Task 4: <ServerMenu> (a worker's or node's ⋯; was the row's
 * Revoke… and Remove… buttons): Revoke… (lost or stolen) unless revoked,
 * a separator, a red Remove…, each with the lock icon (a fresh sign-in
 * follows); a dropdown at md and up, a bottom sheet with 44 px rows below.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { ServerMenu } from './server-menu';
import { renderServers, server, serveServers } from './test-helpers';

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const nas = server('nas-garage', 'Garage NAS');

describe('<ServerMenu>', () => {
  it('revoke and remove in the menu with the lock icon', async () => {
    serveServers();
    const onRevoke = vi.fn();
    const onRemove = vi.fn();
    const { baseElement } = renderServers(
      <main>
        <ServerMenu server={nas} onRevoke={onRevoke} onRemove={onRemove} />
      </main>
    );
    await userEvent.click(await screen.findByRole('button', { name: 'More actions for nas-garage' }));
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((i) => i.textContent)).toEqual(['Revoke… (lost or stolen)', 'Remove…']);
    expect(items.map((i) => i.getAttribute('data-srv-act'))).toEqual(['revoke', 'remove']);
    for (const i of items) expect(i.querySelector('svg.lucide-lock')).not.toBeNull();
    expect(items[1]!.className).toContain('text-danger-text');
    const menu = items[0]!.closest<HTMLElement>('[role="menu"]')!;
    expect(menu.querySelectorAll('[role="separator"]')).toHaveLength(1);
    expect((await axe(menu, AXE_RULES)).violations).toEqual([]);
    expect((await axe(baseElement.querySelector('main')!, AXE_RULES)).violations).toEqual([]);
    await userEvent.click(items[0]!);
    expect(onRevoke).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: 'More actions for nas-garage' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Remove…' }));
    expect(onRemove).toHaveBeenCalledTimes(1);
    cleanup();

    // A revoked server: Remove… only.
    serveServers();
    renderServers(<ServerMenu server={{ ...nas, state: 'revoked' }} onRevoke={onRevoke} onRemove={onRemove} />);
    await userEvent.click(await screen.findByRole('button', { name: 'More actions for nas-garage' }));
    expect((await screen.findAllByRole('menuitem')).map((i) => i.getAttribute('data-srv-act'))).toEqual(['remove']);
    cleanup();

    // Below md: a bottom sheet titled with the name, 44 px rows, the same hooks.
    stubWide(false);
    serveServers();
    renderServers(<ServerMenu server={nas} onRevoke={onRevoke} onRemove={onRemove} />);
    await userEvent.click(await screen.findByRole('button', { name: 'More actions for nas-garage' }));
    const sheet = await screen.findByRole('dialog', { name: 'Garage NAS' });
    const buttons = [...sheet.querySelectorAll<HTMLElement>('[data-srv-act]')];
    expect(buttons.map((b) => b.textContent)).toEqual(['Revoke… (lost or stolen)', 'Remove…']);
    for (const b of buttons) {
      expect(b.className).toContain('min-h-[var(--pc-touch)]');
      expect(b.querySelector('svg.lucide-lock')).not.toBeNull();
    }
    expect((await axe(sheet, AXE_RULES)).violations).toEqual([]);
    await userEvent.click(within(sheet).getByRole('button', { name: 'Remove…' }));
    expect(onRemove).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('impersonation: both off with the reason', async () => {
    serveServers({}, { impersonating: true });
    const onRevoke = vi.fn();
    const onRemove = vi.fn();
    const { unmount } = renderServers(<ServerMenu server={nas} onRevoke={onRevoke} onRemove={onRemove} />);
    await userEvent.click(await screen.findByRole('button', { name: 'More actions for nas-garage' }));
    await screen.findAllByRole('menuitem');
    for (const act of ['revoke', 'remove']) {
      const item = document.querySelector(`[data-srv-act="${act}"]`)!;
      await vi.waitFor(() => expect(item).toHaveAttribute('aria-disabled', 'true'));
      expect(item.textContent).toContain(READ_ONLY_REASON);
      await userEvent.click(item);
    }
    expect(onRevoke).not.toHaveBeenCalled();
    expect(onRemove).not.toHaveBeenCalled();
    unmount();

    stubWide(false);
    serveServers({}, { impersonating: true });
    renderServers(<ServerMenu server={nas} onRevoke={onRevoke} onRemove={onRemove} />);
    await userEvent.click(await screen.findByRole('button', { name: 'More actions for nas-garage' }));
    const sheet = await screen.findByRole('dialog', { name: 'Garage NAS' });
    for (const name of ['Revoke… (lost or stolen)', 'Remove…']) {
      const b = within(sheet).getByRole('button', { name });
      await vi.waitFor(() => expect(b).toBeDisabled());
      expect(b.closest('[data-write-blocked]')!.textContent).toContain(READ_ONLY_REASON);
    }
    expect(onRevoke).not.toHaveBeenCalled();
    expect(onRemove).not.toHaveBeenCalled();
  });
});
