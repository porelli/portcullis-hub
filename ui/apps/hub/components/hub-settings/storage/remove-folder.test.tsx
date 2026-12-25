/**
 * Plan 7c Task 6: removing a shared folder through useFolderDialogs().remove
 * (was web/folders.js removePanel / removeFolder, an inline typed row; the
 * mockup's "Remove" and "Remove refused while in use"). Review Focus 4: a
 * folder in use gets a Close-only dialog and nothing is sent; a stale list
 * answered in_use shows the users as links; only the trimmed exact id
 * enables Remove.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import type { FolderView } from '@portcullis/api';
import { linkHref, stubWide } from '../../../test/test-render';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { useFolders } from '../../../lib/hub-settings/storage/queries';
import { FolderDialogsProvider, useFolderDialogs } from './folder-dialogs';
import { advance, axeReal, fakeClock, mockFolders, renderStorage, serveStorage, type Sent } from './test-helpers';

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
const deletes = (sent: Sent[]) => sent.filter((s) => s.method === 'DELETE');
const gets = (sent: Sent[]) => sent.filter((s) => s.method === 'GET' && s.path === '/api/folders');

function Opener() {
  const folders = useFolders();
  const d = useFolderDialogs();
  return (
    <>
      {(folders.data || []).map((f: FolderView) => (
        <button key={f.id} type="button" data-open={f.id} onClick={() => d.remove(f)}>
          remove {f.id}
        </button>
      ))}
    </>
  );
}

async function open(id: string, del?: () => Response, folders?: FolderView[]) {
  const sent = serveStorage(del ? { [`DELETE /api/folders/${id}`]: del } : {}, { folders });
  const r = renderStorage(
    <FolderDialogsProvider>
      <Opener />
    </FolderDialogsProvider>
  );
  await advance();
  await advance(100);
  fireEvent.click(q(`[data-open="${id}"]`)!);
  await advance();
  return { ...r, sent };
}

const type = async (v: string) => {
  fireEvent.change(q('[data-fd-del-input]')!, { target: { value: v } });
  await advance();
};

const IN_USE = 'shared folder scans is used by jellyfin';

describe('removing a shared folder', () => {
  it('typed id gates Remove; a refusal stays in the dialog', async () => {
    let refuse = true;
    const { sent, baseElement } = await open('scans', () =>
      refuse ? json({ error: 'the folder is being changed: try again' }, 409) : new Response(null, { status: 204 })
    );
    const dlg = screen.getByRole('dialog', { name: 'Remove the shared folder Scans?' });
    expect(dlg.textContent).toContain('Only the definition goes: its files and permissions on disk stay as they are.');
    const input = q<HTMLInputElement>('[data-fd-del-input]')!;
    expect(input.id).toBe('fd-del-scans');
    expect(screen.getByLabelText('Type scans to confirm')).toBe(input);
    const go = q<HTMLButtonElement>('[data-fd-del-go]')!;
    expect(go.textContent).toBe('Remove');
    expect(go.className).toMatch(/danger/);
    expect(q('[data-fd-del-cancel]')!.textContent).toBe('Cancel');
    expect(q('[data-fd-del-result]')).not.toBeNull();
    expect(await axeReal(baseElement)).toEqual([]);
    expect(go).toBeDisabled();
    await type('scan');
    expect(go).toBeDisabled();
    await type('Scans');
    expect(go).toBeDisabled();
    // As the old trim(): a trailing space still matches.
    await type('scans ');
    expect(go).toBeEnabled();
    fireEvent.click(go);
    await advance();
    expect(deletes(sent).map((s) => s.path)).toEqual(['/api/folders/scans']);
    // The refusal stays in the dialog's result slot; no toast.
    expect(q('[data-fd-del-result] [role="alert"]')!.textContent).toBe('the folder is being changed: try again');
    expect(screen.getByRole('dialog')).toBe(dlg);
    expect(await axeReal(baseElement)).toEqual([]);
    refuse = false;
    const before = gets(sent).length;
    fireEvent.click(go);
    await advance();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.body.textContent).toContain('Shared folder scans removed.');
    expect(gets(sent).length).toBeGreaterThan(before);
  });

  it('Cancel sends nothing', async () => {
    const { sent } = await open('scans', () => new Response(null, { status: 204 }));
    await type('scans');
    fireEvent.click(q('[data-fd-del-cancel]')!);
    await advance();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(deletes(sent)).toEqual([]);
  });

  it('a folder in use is refused before and by the server', async () => {
    // Before: the list says Media is in use: a Close-only dialog, nothing sent.
    const { sent, baseElement } = await open('media');
    const dlg = screen.getByRole('dialog', { name: 'Remove the shared folder Media?' });
    expect(dlg.textContent).toContain('Only the definition goes: its files and permissions on disk stay as they are.');
    expect(screen.getByRole('alert').textContent).toBe(
      'Refused while apps use it: jellyfin, qbittorrent. Remove the uses in their Settings first.'
    );
    expect(q('[data-fd-del-input]')).toBeNull();
    expect(q('[data-fd-del-go]')).toBeNull();
    const buttons = [...dlg.querySelectorAll('[data-fd-actions] button')].map((b) => b.textContent);
    expect(buttons).toEqual(['Close']);
    expect(document.activeElement?.textContent).toBe('Close');
    expect(await axeReal(baseElement)).toEqual([]);
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' }).at(-1)!);
    await advance();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(deletes(sent)).toEqual([]);

    // By the server: a stale list (scans in use since) answers in_use with by.
    cleanup();
    const stale = await open(
      'scans',
      () =>
        new Response(JSON.stringify({ error: IN_USE }), {
          status: 409,
          headers: {
            'Content-Type': 'application/json',
            'X-Portcullis-Error-Kind': 'in_use',
            'X-Portcullis-Error-By': 'instance:jellyfin',
          },
        }),
      mockFolders()
    );
    await type('scans');
    fireEvent.click(q('[data-fd-del-go]')!);
    await advance();
    const slot = q('[data-fd-del-result]')!;
    expect(slot.textContent).toContain(IN_USE);
    expect(linkHref(slot.querySelector('a')!)).toBe('/apps/instance/?id=jellyfin');
    expect(screen.getByRole('dialog', { name: 'Remove the shared folder Scans?' })).toBeInTheDocument();
    expect(await axeReal(stale.baseElement)).toEqual([]);
    // M2: the user's link closes the dialog before it navigates (as UsedBy's sheet does).
    fireEvent.click(slot.querySelector('a')!);
    await advance();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('while the DELETE is in flight nothing closes the dialog; its refusal shows', async () => {
    let answer!: (r: Response) => void;
    const pending = new Promise<Response>((r) => (answer = r));
    const { sent } = await open('scans', () => pending as unknown as Response, mockFolders());
    await type('scans');
    fireEvent.click(q('[data-fd-del-go]')!);
    await advance();
    expect(deletes(sent)).toHaveLength(1);
    const dlg = screen.getByRole('dialog', { name: 'Remove the shared folder Scans?' });
    // Esc, Cancel and ✕ do nothing while it runs (holdWhileBusy).
    fireEvent.keyDown(dlg, { key: 'Escape' });
    await advance();
    expect(q<HTMLButtonElement>('[data-fd-del-cancel]')).toBeDisabled();
    fireEvent.click(q('[data-fd-del-cancel]')!);
    await advance();
    expect(screen.getByRole('dialog', { name: 'Remove the shared folder Scans?' })).toBe(dlg);
    answer(
      new Response(JSON.stringify({ error: IN_USE }), {
        status: 409,
        headers: { 'Content-Type': 'application/json', 'X-Portcullis-Error-Kind': 'in_use', 'X-Portcullis-Error-By': 'instance:jellyfin' },
      })
    );
    await advance();
    expect(q('[data-fd-del-result]')!.textContent).toContain(IN_USE);
    expect(q<HTMLButtonElement>('[data-fd-del-cancel]')).toBeEnabled();
  });
});
