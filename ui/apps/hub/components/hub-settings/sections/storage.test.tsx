/**
 * Plan 7c Task 3: <StorageSection> (the plan's storage-section.test.tsx,
 * ruling R1): it mounts in #folders-root with the Shared folders card and
 * sets the header's status line; one card, so no jump links. Without a
 * QueryClientProvider (the shell's registry test) it draws the bare root.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { FolderView } from '@portcullis/api';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { SectionStatusLine, SectionStatusProvider } from '../section-status';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { FolderDialogsProvider } from '../storage/folder-dialogs';
import { folder, identityCheck, mockFolders, renderStorage, serveStorage, undoPlan } from '../storage/test-helpers';
import { StorageSection, storageStatus } from './storage';

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const status = () => document.querySelector('[data-settings-status]')?.textContent;

/** The section; with dialogs, inside the Hub shell's <FolderDialogsProvider>. */
function renderSection(dialogs = false) {
  const tree = (
    <SectionStatusProvider>
      <SectionStatusLine />
      <main>
        <StorageSection query={new URLSearchParams()} />
      </main>
    </SectionStatusProvider>
  );
  return renderStorage(dialogs ? <FolderDialogsProvider>{tree}</FolderDialogsProvider> : tree);
}

const u = (instance: string) => ({ instance, key: 'k', label: '', subpath: '', access: 'read', declared: true, read_only: true });

describe('<StorageSection>', () => {
  it('mounts in #folders-root with its status line', async () => {
    serveStorage();
    const { container } = renderSection();
    await screen.findByText('Family photos');
    expect([...container.querySelectorAll('[id$="-root"]')].map((e) => e.id)).toEqual(['folders-root']);
    expect(container.querySelector('#folders-root section#folders [data-fd-row="family-photos"]')).not.toBeNull();
    expect(container.querySelector('#folders-root nav')).toBeNull(); // no jump links
    // The mockup's three folders: 2 servers, 4 apps.
    await waitFor(() => expect(status()).toBe('3 shared folders on 2 servers · 4 apps use them'));
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    serveStorage({}, { folders: [] });
    renderSection();
    await screen.findByRole('heading', { name: 'No shared folders yet' });
    await waitFor(() => expect(status()).toBe('No shared folders'));
  });

  it('Add and Edit open the folder sheet', async () => {
    serveStorage();
    const { container } = renderSection();
    await screen.findByText('Family photos');
    await userEvent.click(container.querySelector<HTMLButtonElement>('button[data-fd-add]')!);
    const add = await screen.findByRole('dialog', { name: 'Add a shared folder' });
    await userEvent.click(add.querySelector<HTMLButtonElement>('button[data-fd-close]')!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await userEvent.click(container.querySelector<HTMLButtonElement>('[data-fd-row="media"] button[data-fd-edit="media"]')!);
    const edit = await screen.findByRole('dialog', { name: 'Edit shared folder' });
    expect(edit.querySelector('code')?.textContent).toBe('media');
    await waitFor(() => expect(edit.querySelector<HTMLInputElement>('#fd-name')?.value).toBe('Media'));
  });

  it('the ⋯ menu opens Re-check, Undo and Remove', async () => {
    serveStorage({
      'POST /api/folders/family-photos/undo/preview': () => json(undoPlan()),
      'POST /api/folders/family-photos/recheck/preview': () => json({ ...identityCheck(), folder: 'family-photos', path: '/srv/photos' }),
    });
    const { container } = renderSection(true);
    await screen.findByText('Family photos');
    // Every read answered (the servers name Media's worker): the rows are settled.
    await waitFor(() => expect(container.querySelector('[data-fd-row="media"] [data-fd-server]')?.textContent).toBe('nas-garage'));
    /** The ⋯ of a folder, then its menu item (by its hook). */
    const pick = async (name: string, hook: string) => {
      await userEvent.click(screen.getByRole('button', { name: `More actions for ${name}` }));
      const item = (await screen.findAllByRole('menuitem')).find((i) => i.matches(`[${hook}]`));
      await userEvent.click(item!);
    };
    const closeIt = async () => {
      await userEvent.click(screen.getAllByRole('button', { name: /^(Close|Cancel)$/ }).at(-1)!);
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    };
    await pick('Family photos', 'data-fd-recheck="family-photos"');
    await screen.findByRole('dialog', { name: 'Re-check the identity of Family photos?' });
    await closeIt();
    await pick('Family photos', 'data-fd-undo="family-photos"');
    await screen.findByRole('dialog', { name: 'Undo the last fix of Family photos' });
    await closeIt();
    await pick('Scans', 'data-fd-remove="scans"');
    await screen.findByRole('dialog', { name: 'Remove the shared folder Scans?' });
    expect(document.querySelector('[data-fd-del-input]')).not.toBeNull();
  });

  it('the status words', () => {
    const five: FolderView[] = [
      ...mockFolders().slice(0, 2),
      folder({ id: 'scans', uses: [u('paperless'), u('immich')] }),
      folder({ id: 'x', uses: [] }),
    ];
    expect(storageStatus(five.slice(0, 3))).toBe('3 shared folders on 2 servers · 5 apps use them');
    expect(storageStatus([])).toBe('No shared folders');
    expect(storageStatus([folder({ uses: [u('immich')] })])).toBe('1 shared folder on 1 server · 1 app uses it');
    expect(storageStatus([folder(), folder({ id: 'b' })])).toBe('2 shared folders on 1 server · no apps use them');
  });

  it('without a query client: the bare root', () => {
    const { container } = render(<StorageSection query={new URLSearchParams()} />);
    expect(container.innerHTML).toBe('<div id="folders-root"></div>');
  });
});
