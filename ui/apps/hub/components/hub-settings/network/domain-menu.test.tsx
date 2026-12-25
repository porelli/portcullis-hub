/**
 * Plan 7b Task 6: <DomainMenu> (a domain's ⋯; was the row's Replace token
 * and Remove buttons): Replace token… and a red Remove…, a dropdown at md
 * and up, a bottom sheet below; both off while impersonating.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { DomainMenu } from './domain-menu';
import { renderNetwork, serveNetwork } from './test-helpers';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/settings',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('<DomainMenu>', () => {
  it('replace token and remove, as a dropdown and as a bottom sheet', async () => {
    serveNetwork();
    const onReplace = vi.fn();
    const onRemove = vi.fn();
    const { baseElement } = renderNetwork(
      <main>
        <DomainMenu name="team-b.example.org" onReplace={onReplace} onRemove={onRemove} />
      </main>
    );
    await userEvent.click(await screen.findByRole('button', { name: 'More actions for team-b.example.org' }));
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((i) => i.textContent)).toEqual(['Replace token…', 'Remove…']);
    expect(items[0]!.getAttribute('data-domain-token')).toBe('team-b.example.org');
    expect(items[1]!.getAttribute('data-domain-delete')).toBe('team-b.example.org');
    expect(items[1]!.className).toContain('text-danger-text');
    // The open menu itself (its popper sits outside the page's landmarks).
    expect((await axe(items[0]!.closest<HTMLElement>('[role="menu"]')!, AXE_RULES)).violations).toEqual([]);
    expect((await axe(baseElement.querySelector('main')!, AXE_RULES)).violations).toEqual([]);
    await userEvent.click(items[0]!);
    expect(onReplace).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: 'More actions for team-b.example.org' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Remove…' }));
    expect(onRemove).toHaveBeenCalledTimes(1);
    cleanup();

    stubWide(false);
    serveNetwork();
    renderNetwork(<DomainMenu name="team-b.example.org" onReplace={onReplace} onRemove={onRemove} />);
    await userEvent.click(await screen.findByRole('button', { name: 'More actions for team-b.example.org' }));
    const sheet = await screen.findByRole('dialog', { name: 'team-b.example.org' });
    await userEvent.click(within(sheet).getByRole('button', { name: 'Remove…' }));
    expect(onRemove).toHaveBeenCalledTimes(2);
  });

  it('impersonation disables the items', async () => {
    serveNetwork({}, { impersonating: true });
    const onReplace = vi.fn();
    const onRemove = vi.fn();
    renderNetwork(<DomainMenu name="team-b.example.org" onReplace={onReplace} onRemove={onRemove} />);
    await userEvent.click(await screen.findByRole('button', { name: 'More actions for team-b.example.org' }));
    const items = await screen.findAllByRole('menuitem');
    for (const i of items) {
      expect(i).toHaveAttribute('aria-disabled', 'true');
      expect(i.textContent).toContain(READ_ONLY_REASON);
    }
    cleanup();

    stubWide(false);
    serveNetwork({}, { impersonating: true });
    renderNetwork(<DomainMenu name="team-b.example.org" onReplace={onReplace} onRemove={onRemove} />);
    await userEvent.click(await screen.findByRole('button', { name: 'More actions for team-b.example.org' }));
    const sheet = await screen.findByRole('dialog', { name: 'team-b.example.org' });
    for (const b of [
      within(sheet).getByRole('button', { name: 'Replace token…' }),
      within(sheet).getByRole('button', { name: 'Remove…' }),
    ]) {
      expect(b).toBeDisabled();
      expect(b).toHaveAttribute('title', READ_ONLY_REASON);
    }
    expect(onReplace).not.toHaveBeenCalled();
    expect(onRemove).not.toHaveBeenCalled();
  });
});
