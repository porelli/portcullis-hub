import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { FolderPick, folderRefOf } from './folder';
import { opt, renderEditor, serveEditors } from '../../../test/editor-render';
import { AXE_RULES } from '../../../test/test-render';
import { IMPERSONATING, makeSession } from '../../../../../packages/ui/test/session-fixture';

afterEach(cleanup);

const media = opt('path', { key: 'media', label: 'Media' });

describe('<FolderPick>', () => {
  it('folder change and use default', async () => {
    const sent = serveEditors();
    const onChoose = vi.fn();
    const onUseDefault = vi.fn();
    const { container } = renderEditor(
      <FolderPick o={media} value="folder:photos" onChoose={onChoose} onUseDefault={onUseDefault} />
    );
    const box = await screen.findByText('Photos');
    const pick = container.querySelector('[data-folder-pick]')!;
    expect(pick).toHaveAttribute('data-key', 'media');
    expect(pick).toContainElement(box);
    expect(pick).toHaveTextContent('Photos (/srv/photos)');
    expect(pick.querySelector('code')).toHaveTextContent('/srv/photos');
    expect(sent.filter((s) => s.path === '/api/folders')).toHaveLength(1);

    const change = container.querySelector<HTMLButtonElement>('[data-action="folder-change"]')!;
    expect(change).toHaveTextContent('Change…');
    expect(change).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(change);
    expect(change).toHaveAttribute('aria-expanded', 'true');
    const list = screen.getByRole('list', { name: 'Shared folders for Media' });
    expect(within(list).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Shared folder: Photos/srv/photos',
      'Shared folder: Paperwork/srv/docs',
    ]);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    await userEvent.click(within(list).getByRole('button', { name: /Paperwork/ }));
    expect(onChoose).toHaveBeenCalledWith('docs');
    expect(screen.queryByRole('list')).toBeNull();

    // Cancel closes the list without a choice.
    await userEvent.click(change);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('list')).toBeNull();
    expect(onChoose).toHaveBeenCalledTimes(1);

    const def = container.querySelector<HTMLButtonElement>('[data-action="use-default"]')!;
    expect(def).toHaveTextContent('Use the default');
    await userEvent.click(def);
    expect(onUseDefault).toHaveBeenCalledTimes(1);
  });

  it('a subfolder, a missing folder, a custom path and a folder-only field', async () => {
    const show = async (ui: React.ReactElement) => {
      cleanup();
      serveEditors();
      const { container } = renderEditor(ui);
      await screen.findByText(/Custom path|Photos|missing|Choose a shared folder/);
      return container;
    };
    let c = await show(<FolderPick o={media} value="folder:photos/2026" onChoose={() => {}} />);
    expect(c.querySelector('[data-folder-pick]')).toHaveTextContent('Photos (/srv/photos/2026)');
    // No "Use the default" without the caller's action.
    expect(c.querySelector('[data-action="use-default"]')).toBeNull();

    c = await show(<FolderPick o={media} value="folder:gone" onChoose={() => {}} />);
    expect(c.querySelector('[data-folder-pick]')).toHaveTextContent('gone (missing)');

    c = await show(<FolderPick o={media} value="/srv/media" onChoose={() => {}} />);
    expect(c.querySelector('[data-folder-pick]')).toHaveTextContent('Custom path');
    expect(c.querySelector('[data-action="folder-change"]')).toHaveTextContent('Change…');

    const only = { ...media, folder_only: true };
    c = await show(<FolderPick o={only} value={undefined} onChoose={() => {}} onUseDefault={() => {}} />);
    expect(c.querySelector('[data-action="folder-change"]')).toHaveTextContent('Choose a shared folder…');
    c = await show(<FolderPick o={only} value="folder:photos" onChoose={() => {}} onUseDefault={() => {}} />);
    // A folder-only field has no custom path to go back to.
    expect(c.querySelector('[data-action="use-default"]')).toBeNull();
  });

  it('a folder-only field without folders says where to add one', async () => {
    serveEditors({ 'GET /api/folders': () => new Response(JSON.stringify({ folders: [] }), { headers: { 'Content-Type': 'application/json' } }) });
    const { container } = renderEditor(<FolderPick o={opt('path', { folder_only: true })} value={undefined} onChoose={() => {}} />);
    expect(await screen.findByText('Add a shared folder under Settings → Storage first.')).toBeTruthy();
    expect(container.querySelector('[data-action="folder-change"]')).toBeNull();
  });

  it('is read-only while impersonating', async () => {
    serveEditors({}, makeSession({ impersonation: IMPERSONATING }));
    const { container } = renderEditor(<FolderPick o={media} value="folder:photos" onChoose={() => {}} onUseDefault={() => {}} />);
    await screen.findByText('Photos');
    expect(container.querySelector('[data-action="folder-change"]')).toBeDisabled();
    expect(container.querySelector('[data-action="use-default"]')).toBeDisabled();
    expect(container).toHaveTextContent('Read-only while impersonating');
  });

  it('folderRefOf reads folder:<id>[/<sub>]', () => {
    expect(folderRefOf('folder:photos/a/b')).toEqual({ id: 'photos', sub: 'a/b' });
    expect(folderRefOf('folder:photos')).toEqual({ id: 'photos', sub: '' });
    expect(folderRefOf('/srv/x')).toBeNull();
    expect(folderRefOf('folder:Bad')).toBeNull();
  });
});
