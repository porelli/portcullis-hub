/**
 * Plan 7c Task 4: <FolderSheet> (was web/folders.js openEdit / saveEdit):
 * the Add and Edit form in a sheet, the old save checks in the old order
 * and words, the POST / PUT bodies, a refusal kept in the sheet, and a
 * create's warnings turning the sheet into the folder's Edit.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { GID_HINT, GID_PLACEHOLDER, ID_HINT, ID_REFUSAL } from '../../../lib/hub-settings/storage/model';
import { FolderSheet, GID_REFUSAL, NAME_REFUSAL, SERVER_HINT } from './folder-sheet';
import { SERVERS, folder, renderStorage, serveStorage, type Sent } from './test-helpers';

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

const q = <T extends Element = HTMLInputElement>(sel: string) => document.querySelector<T>(sel)!;
const result = () => q<HTMLElement>('[data-fd-save-result]');
const writes = (sent: Sent[]) => sent.filter((s) => s.method !== 'GET');

async function openAdd(onClose = vi.fn()) {
  const r = renderStorage(<FolderSheet onClose={onClose} />);
  const sheet = await screen.findByRole('dialog', { name: 'Add a shared folder' });
  return { ...r, sheet, onClose };
}

describe('<FolderSheet>', () => {
  it('add: id follows the name until typed; server only with workers', async () => {
    serveStorage({
      'GET /api/servers': () =>
        json({
          servers: [{ ...SERVERS[0]!, bind_roots: ['/srv'] }, SERVERS[1]!, { ...SERVERS[1]!, id: 'srv-new', name: 'attic-pi', state: 'joining' }],
          fresh_auth: null,
          add_kind: 'worker',
        }),
    });
    const { sheet, baseElement } = await openAdd();
    expect(sheet.textContent).toContain('Settings → Storage');
    const form = sheet.querySelector('form[data-fd-form]')!;
    expect(form).not.toBeNull();
    const name = form.querySelector<HTMLInputElement>('input#fd-name')!;
    await waitFor(() => expect(document.activeElement).toBe(name));
    expect(within(sheet).getByLabelText('Name')).toBe(name);
    expect(name.maxLength).toBe(64);
    expect(name.required).toBe(true);
    const id = form.querySelector<HTMLInputElement>('input#fd-id')!;
    expect(within(sheet).getByLabelText('Id')).toBe(id);
    expect(sheet.textContent).toContain(ID_HINT);
    expect(id.maxLength).toBe(31);

    // The server: the primary, then each ready worker (not a joining one).
    const server = await waitFor(() => form.querySelector<HTMLSelectElement>('select#fd-server')!);
    expect(within(sheet).getByLabelText('Server')).toBe(server);
    expect([...server.options].map((o) => [o.value, o.textContent])).toEqual([
      ['', 'the primary'],
      ['srv-garage', 'nas-garage (worker)'],
    ]);
    expect(sheet.textContent).toContain(SERVER_HINT);
    expect(SERVER_HINT).toBe('The host the folder is on: only that server’s apps can use it.');

    // The path hint follows the chosen server's bind roots.
    await waitFor(() => expect(sheet.textContent).toContain('Under one of the Hub’s bind roots: /srv.'));
    await userEvent.selectOptions(server, 'srv-garage');
    expect(sheet.textContent).toContain('Under one of the Hub’s bind roots: /tank.');

    // The id follows the name until the admin types in it.
    await userEvent.type(name, 'Family Recipes!');
    expect(id.value).toBe('family-recipes');
    await userEvent.type(id, '-2');
    expect(id.value).toBe('family-recipes-2');
    await userEvent.type(name, ' Book');
    expect(id.value).toBe('family-recipes-2');

    const desc = form.querySelector<HTMLTextAreaElement>('textarea#fd-desc')!;
    expect(within(sheet).getByLabelText('Description')).toBe(desc);
    expect(desc.maxLength).toBe(500);

    // The folded gid.
    const details = sheet.querySelector('details')!;
    expect(details.open).toBe(false);
    expect(details.querySelector('summary')!.textContent).toBe('Advanced: adopt an existing host group');
    const gid = form.querySelector<HTMLInputElement>('input#fd-gid')!;
    expect(details.contains(gid)).toBe(true);
    expect(within(sheet).getByLabelText('Group id (gid)')).toBe(gid);
    expect(gid.placeholder).toBe(GID_PLACEHOLDER);
    expect(details.textContent).toContain(GID_HINT);

    // Add has no Used by.
    expect(sheet.querySelector('[data-fd-use], [data-fd-usedby-none]')).toBeNull();
    expect(sheet.querySelector('button[data-fd-save]')!.textContent).toBe('Save');
    expect(sheet.querySelector('button[data-fd-close]')!.textContent).toBe('Cancel');
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);
  });

  it('add without a ready worker: no server field', async () => {
    serveStorage({ 'GET /api/servers': () => json({ servers: [SERVERS[0]!], fresh_auth: null, add_kind: 'worker' }) });
    const { sheet } = await openAdd();
    await waitFor(() => expect(sheet.textContent).toContain('Under one of the Hub’s bind roots (HUB_OVERRIDE_BIND_ROOTS).'));
    expect(sheet.querySelector('#fd-server')).toBeNull();
  });

  it('edit: the folder filled in, its id, Used by, no id, server or gid', async () => {
    serveStorage();
    const r = renderStorage(<FolderSheet id="family-photos" onClose={vi.fn()} />);
    const sheet = await screen.findByRole('dialog', { name: 'Edit shared folder' });
    await waitFor(() => expect(q('#fd-name').value).toBe('Family photos'));
    expect(sheet.querySelector('code')?.textContent).toBe('family-photos');
    expect(q('#fd-path').value).toBe('/srv/photos');
    expect(q<HTMLTextAreaElement>('#fd-desc').value).toBe('Everything from the phones, sorted by Immich.');
    expect(sheet.querySelector('#fd-id, #fd-server, #fd-gid, details')).toBeNull();
    expect([...sheet.querySelectorAll('[data-fd-use]')].map((u) => u.getAttribute('data-fd-use'))).toEqual([
      'immich/library',
      'nextcloud-family/external_storage',
    ]);
    expect((await axe(r.baseElement, AXE_RULES)).violations).toEqual([]);
  });

  it('save checks in the old order, then posts; refusal stays in the sheet', async () => {
    const answers = [
      () => json({ error: 'path /srv/photos overlaps the shared folder family-photos' }, 409),
      () => json({ error: 'the path is not a directory', field: 'path' }, 400),
      () => json({ folder: folder({ id: 'recipes', name: 'Recipes' }), warnings: [] }, 201),
    ];
    const sent = serveStorage({ 'POST /api/folders': () => answers.shift()!() });
    const { sheet, onClose, baseElement } = await openAdd();
    await waitFor(() => expect(sheet.querySelector('#fd-server')).not.toBeNull());
    const save = sheet.querySelector<HTMLButtonElement>('button[data-fd-save]')!;
    const id = q('#fd-id');
    const gid = q('#fd-gid');

    // The id first, then the gid, then the name; each said inline, nothing sent.
    await userEvent.type(id, '1bad');
    await userEvent.click(sheet.querySelector('summary')!);
    await userEvent.type(gid, '15x');
    await userEvent.click(save);
    expect(sheet.textContent).toContain(ID_REFUSAL);
    expect(sheet.textContent).not.toContain(GID_REFUSAL);
    expect(sheet.textContent).not.toContain(NAME_REFUSAL);
    expect(document.activeElement).toBe(id);
    expect(q<HTMLElement>('[data-fd-err="id"]').getAttribute('role')).toBe('alert');
    expect(id.getAttribute('aria-invalid')).toBe('true');

    await userEvent.clear(id);
    await userEvent.type(id, 'recipes');
    await userEvent.click(save);
    expect(sheet.textContent).not.toContain(ID_REFUSAL);
    expect(sheet.textContent).toContain(GID_REFUSAL);
    expect(GID_REFUSAL).toBe('The gid must be a whole number.');
    expect(sheet.textContent).not.toContain(NAME_REFUSAL);

    await userEvent.clear(gid);
    await userEvent.type(gid, '1500');
    await userEvent.click(save);
    expect(sheet.textContent).not.toContain(GID_REFUSAL);
    expect(sheet.textContent).toContain(NAME_REFUSAL);
    expect(NAME_REFUSAL).toBe('A name is required.');
    expect(writes(sent)).toHaveLength(0);
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);

    // The POST: its body as the old one.
    await userEvent.type(q('#fd-name'), '  Recipes ');
    await userEvent.type(q('#fd-path'), ' /srv/recipes ');
    await userEvent.type(q<HTMLTextAreaElement>('#fd-desc'), ' Mealie ');
    await userEvent.selectOptions(q<HTMLSelectElement>('#fd-server'), 'srv-garage');
    await userEvent.click(save);
    await waitFor(() => expect(result().querySelector('[role="alert"]')).not.toBeNull());
    expect(sheet.textContent).not.toContain(NAME_REFUSAL);
    expect(writes(sent).map((s) => [s.method, s.path, s.body])).toEqual([
      [
        'POST',
        '/api/folders',
        { id: 'recipes', name: 'Recipes', path: '/srv/recipes', description: 'Mealie', create: false, server: 'srv-garage', gid: 1500 },
      ],
    ]);
    // A refusal stays in the sheet, inline.
    expect(result().textContent).toContain('path /srv/photos overlaps the shared folder family-photos');
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Add a shared folder' })).toBe(sheet);
    expect(save.disabled).toBe(false);

    // A refusal with a field goes under that field.
    await userEvent.click(save);
    await waitFor(() => expect(q<HTMLElement>('[data-fd-err="path"]')?.textContent).toBe('the path is not a directory'));
    expect(q<HTMLElement>('[data-fd-err="path"]').getAttribute('role')).toBe('alert');
    expect(result().textContent).not.toContain('the path is not a directory');
    expect(result().textContent).not.toContain('overlaps');

    // Saved: the toast, closed.
    await userEvent.click(save);
    await screen.findByText('Shared folder Recipes saved.');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('edit saves with PUT', async () => {
    const sent = serveStorage({ 'PUT /api/folders/family-photos': () => json({ folder: folder() }) });
    const onClose = vi.fn();
    renderStorage(<FolderSheet id="family-photos" onClose={onClose} />);
    const sheet = await screen.findByRole('dialog', { name: 'Edit shared folder' });
    await waitFor(() => expect(q('#fd-name').value).toBe('Family photos'));
    await userEvent.clear(q('#fd-name'));
    await userEvent.type(q('#fd-name'), 'Photos');
    await userEvent.click(sheet.querySelector<HTMLButtonElement>('button[data-fd-save]')!);
    await screen.findByText('Shared folder Photos saved.');
    expect(writes(sent).map((s) => [s.method, s.path, s.body])).toEqual([
      [
        'PUT',
        '/api/folders/family-photos',
        { name: 'Photos', path: '/srv/photos', description: 'Everything from the phones, sorted by Immich.' },
      ],
    ]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('Cancel closes', async () => {
    serveStorage();
    const onClose2 = vi.fn();
    renderStorage(<FolderSheet id="family-photos" onClose={onClose2} />);
    const s2 = await screen.findByRole('dialog', { name: 'Edit shared folder' });
    await waitFor(() => expect(s2.querySelector('button[data-fd-close]')).not.toBeNull());
    await userEvent.click(s2.querySelector<HTMLButtonElement>('button[data-fd-close]')!);
    expect(onClose2).toHaveBeenCalledTimes(1);
  });

  it('create warnings keep the sheet open as Edit', async () => {
    const created = folder({ id: 'recipes', name: 'Recipes', path: '/srv/recipes', gid: 60003 });
    const sent = serveStorage({
      'POST /api/folders': () => json({ folder: created, warnings: ['/srv/recipes is on a filesystem without ACLs: <b>setgid</b> only.'] }, 201),
      'PUT /api/folders/recipes': () => json({ folder: created }),
    });
    const { sheet, onClose, baseElement } = await openAdd();
    await userEvent.type(q('#fd-name'), 'Recipes');
    await userEvent.type(q('#fd-path'), '/srv/recipes');
    await userEvent.click(sheet.querySelector<HTMLButtonElement>('button[data-fd-save]')!);
    await screen.findByText('Shared folder Recipes saved.');
    await waitFor(() => expect(result().textContent).toContain('/srv/recipes is on a filesystem without ACLs: <b>setgid</b> only.'));
    expect(result().querySelector('b')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    // The sheet is now the folder's Edit: its id, no id / server / gid, Save stays.
    const edit = await screen.findByRole('dialog', { name: 'Edit shared folder' });
    expect(edit.querySelector('code')?.textContent).toBe('recipes');
    expect(edit.querySelector('#fd-id, #fd-server, #fd-gid')).toBeNull();
    expect(edit.querySelector('[data-fd-usedby-none]')).not.toBeNull();
    const save = edit.querySelector<HTMLButtonElement>('button[data-fd-save]')!;
    expect(save.disabled).toBe(false);
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);

    await userEvent.click(save);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(writes(sent).map((s) => [s.method, s.path])).toEqual([
      ['POST', '/api/folders'],
      ['PUT', '/api/folders/recipes'],
    ]);
    expect(writes(sent)[1]!.body).toEqual({ name: 'Recipes', path: '/srv/recipes', description: '' });
  });

  it('impersonating: Save and Check path are disabled with the reason; Edit is read only; nothing is sent', async () => {
    const sent = serveStorage(
      { 'POST /api/folders/check': () => json({ path: '/srv/photos', exists: true, created: false, fs_type: 'ext4', acl: true, xattr: true, files: 1, dirs: 1, partial: false, owners: [], summary: 'ok' }) },
      { impersonating: true }
    );
    renderStorage(<FolderSheet id="family-photos" onClose={vi.fn()} />);
    const sheet = await screen.findByRole('dialog', { name: 'Edit shared folder' });
    await waitFor(() => expect(q('#fd-name').value).toBe('Family photos'));
    const save = sheet.querySelector<HTMLButtonElement>('button[data-fd-save]')!;
    await waitFor(() => expect(save.disabled).toBe(true));
    expect(sheet.textContent).toContain(READ_ONLY_REASON);
    expect(q('#fd-name').readOnly).toBe(true);
    expect(q('#fd-path').readOnly).toBe(true);
    expect(q<HTMLTextAreaElement>('#fd-desc').readOnly).toBe(true);
    // R36: Check path is a POST the Hub refuses while impersonating.
    const check = sheet.querySelector<HTMLButtonElement>('button[data-fd-check]')!;
    expect(check.disabled).toBe(true);
    await userEvent.click(check);
    expect(sheet.querySelector('[data-fd-summary]')).toBeNull();
    expect(writes(sent)).toEqual([]);
  });

  it('an unknown id says so', async () => {
    serveStorage();
    renderStorage(<FolderSheet id="nope" onClose={vi.fn()} />);
    const sheet = await screen.findByRole('dialog', { name: 'Edit shared folder' });
    await waitFor(() => expect(within(sheet).getByRole('alert').textContent).toBe('No shared folder nope.'));
    expect(sheet.querySelector('form')).toBeNull();
  });
});
