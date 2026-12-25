/**
 * Plan 7c Task 3: <FoldersCard> (was web/folders.js draw()): the mockup's
 * three folders as a table at md and up and as stacked cards below, their
 * hooks, hostile names as text (Review Focus 5), the empty state and a
 * load error in place.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { shortHubDateTime } from '../../../lib/time/hub-time';
import { FOLDERS_FOOT, FolderCard, FoldersCard } from './folders-card';
import { CHECK_MEDIA, CHECK_PHOTOS, folder, mockFolders, renderStorage, serveStorage } from './test-helpers';

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const at = (iso: string) => shortHubDateTime(iso, 'UTC', Date.now());
const SUB =
  'Host folders several apps use. Each folder gets its own group: its files get that group, setgid and a default ACL, so what one app writes the others can read (or write). Assigning apps is always previewed, a permissions snapshot is saved before anything changes, and the last apply can be undone. Removing a folder never deletes files.';

describe('<FoldersCard>', () => {
  it('rows, words and hooks', async () => {
    const hostile = folder({
      id: 'hostile',
      name: 'Photos <b>',
      description: '<img src=x onerror=alert(1)>',
      path: '/srv/' + 'p'.repeat(4096),
    });
    serveStorage({}, { folders: [...mockFolders(), hostile] });
    const onEdit = vi.fn();
    const onAdd = vi.fn();
    const { container } = renderStorage(<FoldersCard onEdit={onEdit} onAdd={onAdd} />);
    await screen.findByText('Family photos');
    const panel = container.querySelector('[data-fd-panel]')!;
    const card = panel.querySelector<HTMLElement>('section#folders')!;
    expect(within(card).getByRole('heading', { name: 'Shared folders' })).toBeTruthy();
    expect(card.textContent).toContain(SUB);
    expect([...card.querySelectorAll('th')].map((t) => t.textContent)).toEqual([
      'Name',
      'Server',
      'Path',
      'Group (gid)',
      'Apps',
      'Last check',
      'Actions',
    ]);
    const rows = [...card.querySelectorAll<HTMLElement>('tbody tr')];
    expect(rows.map((r) => r.getAttribute('data-fd-row'))).toEqual(['family-photos', 'media', 'scans', 'hostile']);
    const [photos, media, scans, bad] = rows as [HTMLElement, HTMLElement, HTMLElement, HTMLElement];

    expect(photos.querySelector('b, strong')?.textContent).toBe('Family photos');
    expect(photos.querySelector('code')?.textContent).toBe('family-photos');
    expect(photos.textContent).toContain('Everything from the phones, sorted by Immich.');
    expect(photos.querySelector('[data-fd-server]')?.textContent).toBe('primary');
    expect(photos.textContent).toContain('/srv/photos');
    expect(photos.textContent).toContain('60001');
    expect(photos.textContent).not.toContain('adopted');
    const uses = [...photos.querySelectorAll('[data-fd-uses] > div')].map((d) => d.textContent);
    expect(uses).toEqual(['immich → Library (read-only)', 'nextcloud-family → External storage phones (read/write)']);
    expect(photos.textContent).toContain(at(CHECK_PHOTOS));
    expect(photos.textContent).toContain('apply ok');
    expect(photos.querySelector('[data-fd-edit]')?.getAttribute('data-fd-edit')).toBe('family-photos');
    expect(within(photos).getByRole('button', { name: 'More actions for Family photos' })).toBeTruthy();

    // A worker's name (from /api/servers), the adopted gid in words, the partial scan.
    await waitFor(() => expect(media.querySelector('[data-fd-server]')?.textContent).toBe('nas-garage'));
    expect(media.textContent).toContain('1500');
    expect(media.textContent).toContain('adopted');
    expect(media.textContent).toContain(at(CHECK_MEDIA));
    expect(media.textContent).toContain('partial');
    expect(media.textContent).toContain('qbittorrent → Downloads incoming (read-only)');

    expect(scans.textContent).toContain('no apps');
    expect(scans.textContent).toContain('never');

    // Review Focus 5: hostile values are text.
    expect(bad.querySelector('b, strong')?.textContent).toBe('Photos <b>');
    expect(bad.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(container.querySelector('img')).toBeNull();

    expect(card.textContent).toContain(FOLDERS_FOOT);
    expect(FOLDERS_FOOT).toBe(
      'Assigning a folder to an app happens in that app’s Settings tab (a folder setting’s “Shared folder” choice), always previewed first.'
    );
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    await userEvent.click(photos.querySelector<HTMLElement>('[data-fd-edit]')!);
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: 'family-photos' }));
    const add = card.querySelector<HTMLElement>('[data-fd-add]')!;
    expect(add.textContent).toBe('Add a shared folder…');
    await userEvent.click(add);
    expect(onAdd).toHaveBeenCalledTimes(1);
  });

  it('phone cards and the empty state', async () => {
    stubWide(false);
    serveStorage();
    const { container } = renderStorage(<FoldersCard />);
    await screen.findByText('Family photos');
    const cards = [...container.querySelectorAll<HTMLElement>('[data-fd-row]')];
    expect(cards.map((c) => c.getAttribute('data-fd-row'))).toEqual(['family-photos', 'media', 'scans']);
    expect(container.querySelector('table')).toBeNull();
    const [photos, media, scans] = cards as [HTMLElement, HTMLElement, HTMLElement];
    const lines = (c: HTMLElement) => [...c.querySelectorAll('[data-fd-line]')].map((l) => l.textContent);
    expect(lines(photos)).toEqual([
      'Family photos family-photos · apply ok',
      '/srv/photos on primary',
      `group 60001 · last check ${at(CHECK_PHOTOS)}`,
    ]);
    expect(photos.textContent).toContain('immich → Library (read-only)');
    expect(within(photos).getByRole('button', { name: 'Edit…' }).getAttribute('data-fd-edit')).toBe('family-photos');
    expect(within(photos).getByRole('button', { name: 'More actions for Family photos' })).toBeTruthy();
    await waitFor(() => expect(lines(media)[1]).toBe('/tank/media on nas-garage'));
    expect(lines(media)[0]).toBe('Media media · partial');
    expect(lines(media)[2]).toBe(`group 1500 (adopted) · last check ${at(CHECK_MEDIA)}`);
    expect(lines(scans)).toEqual(['Scans scans · not checked', '/srv/scans on primary', 'group 60002 · last check never']);
    expect(scans.textContent).toContain('no apps');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // A long path wraps instead of scrolling the card sideways.
    const long = '/srv/' + 'p'.repeat(4096);
    serveStorage();
    const one = renderStorage(<FolderCard folder={folder({ path: long })} server="primary" />);
    const path = await waitFor(() => {
      const c = [...one.container.querySelectorAll('code')].find((x) => x.textContent === long);
      expect(c).toBeTruthy();
      return c!;
    });
    expect(path.className).toContain('[overflow-wrap:anywhere]');
    cleanup();

    // Empty: the mockup's words and its Add button; no table, no header Add.
    serveStorage({}, { folders: [] });
    const onAdd = vi.fn();
    const empty = renderStorage(<FoldersCard onAdd={onAdd} />);
    await screen.findByRole('heading', { name: 'No shared folders yet' });
    expect(empty.container.textContent).toContain(
      'Add a host folder that several apps should use, like a photo library or a media folder.'
    );
    const adds = empty.container.querySelectorAll<HTMLElement>('[data-fd-add]');
    expect(adds).toHaveLength(1);
    expect(adds[0]!.textContent).toBe('Add a shared folder…');
    expect(empty.container.querySelector('[data-fd-row]')).toBeNull();
    await userEvent.click(adds[0]!);
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect((await axe(empty.container, AXE_RULES)).violations).toEqual([]);
  });

  it('a load error in place, with Try again', async () => {
    let calls = 0;
    serveStorage({
      'GET /api/folders': () => {
        calls++;
        return calls === 1 ? json({ error: 'folders store unreadable' }, 500) : json({ folders: mockFolders() });
      },
    });
    const { container } = renderStorage(<FoldersCard />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain("The shared folders couldn't be loaded: 500");
    expect(container.querySelector('[data-fd-add]')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    await screen.findByText('Family photos');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('impersonation: Add is off with the reason; Edit still opens', async () => {
    serveStorage({}, { impersonating: true });
    const onEdit = vi.fn();
    const { container } = renderStorage(<FoldersCard onEdit={onEdit} />);
    await screen.findByText('Family photos');
    const add = container.querySelector<HTMLButtonElement>('[data-fd-add]')!;
    await waitFor(() => expect(add.disabled).toBe(true));
    expect(container.textContent).toContain(READ_ONLY_REASON);
    const edit = container.querySelector<HTMLButtonElement>('[data-fd-edit="family-photos"]')!;
    expect(edit.disabled).toBe(false);
    await userEvent.click(edit);
    expect(onEdit).toHaveBeenCalledTimes(1);
  });
});
