/**
 * Plan 7c Task 6: <RecheckDialog> through <FolderDialogsProvider> (was
 * web/folders.js openRecheck / applyRecheck; the mockup's "Re-check
 * identity: a different directory"). The apply stores the identity the
 * preview read (its plan_hash); another directory needs the box ticked.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { stubWide } from '../../../test/test-render';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { useFolders } from '../../../lib/hub-settings/storage/queries';
import { FolderDialogsProvider, useFolderDialogs } from './folder-dialogs';
import {
  IMP_REFUSAL,
  advance,
  axeReal,
  fakeClock,
  identityCheck,
  mockFolders,
  refused403,
  renderStorage,
  serveStorage,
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
const applyBtn = () => q<HTMLButtonElement>('#folder-modal-box [data-fd-apply]')!;
const box = () => q<HTMLInputElement>('[data-fd-recheck-confirm]');
const posts = (sent: Sent[], what: 'preview' | 'apply') => sent.filter((s) => s.method === 'POST' && s.path === `/api/folders/media/recheck/${what}`);
const gets = (sent: Sent[]) => sent.filter((s) => s.method === 'GET' && s.path === '/api/folders');

function Opener() {
  const folders = useFolders();
  const d = useFolderDialogs();
  return (
    <button type="button" data-open="" disabled={!folders.data} onClick={() => d.recheck('media')}>
      recheck
    </button>
  );
}

interface Opts {
  preview?: (n: number) => Response;
  apply?: (n: number) => Response;
  impersonating?: boolean;
}

async function open(o: Opts = {}) {
  const n = { preview: 0, apply: 0 };
  const sent = serveStorage(
    {
      'POST /api/folders/media/recheck/preview': () => o.preview?.(n.preview++) ?? json(identityCheck()),
      'POST /api/folders/media/recheck/apply': () => o.apply?.(n.apply++) ?? json({ folder: mockFolders()[1] }),
    },
    { impersonating: o.impersonating }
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

describe('<RecheckDialog>', () => {
  it('same directory: Apply stores; another directory needs the box', async () => {
    const { sent, baseElement } = await open();
    const dlg = screen.getByRole('dialog', { name: 'Re-check the identity of Media?' });
    expect(dlg.textContent).toContain('media · /tank/media on nas-garage');
    expect(dlg.textContent).toContain(
      'After a reboot on btrfs or LVM the folder’s device number can change. This reads /tank/media again and stores what it finds.'
    );
    expect(dlg.textContent).toContain('Nothing changes until you click Apply. Nothing on disk is changed, and no app is restarted.');
    expect(posts(sent, 'preview').map((s) => s.body)).toEqual([{}]);
    // The check's lines as text.
    expect(q('[data-fd-plan]')!.textContent).toContain('Now: device 52, inode 3, mounted from "/".');
    expect(box()).toBeNull();
    expect(document.activeElement?.textContent).toBe('Cancel');
    expect(applyBtn().textContent).toBe('Apply');
    expect(applyBtn()).toBeEnabled();
    expect(await axeReal(baseElement)).toEqual([]);
    const before = gets(sent).length;
    fireEvent.click(applyBtn());
    await advance();
    expect(posts(sent, 'apply').map((s) => s.body)).toEqual([{ plan_hash: 'rc-1', confirm_different_directory: false }]);
    expect(q('[data-fd-op]')!.textContent).toBe('The folder’s new identity is stored.');
    expect(q<HTMLButtonElement>('#folder-modal-box [data-fd-apply]')).toBeNull();
    // The list is read again.
    expect(gets(sent).length).toBeGreaterThan(before);

    // Another directory: the amber note, the box, a red "Use this directory" off until ticked.
    cleanup();
    const other = await open({ preview: () => json(identityCheck({ other: true })) });
    expect(q('[data-fd-plan]')!.textContent).toContain('It isn’t the directory recorded: device 52 inode 3 (recorded 48 inode 3).');
    // Body text on the amber tint (warn-text there is 4.2:1 in the light theme; the e2e suite's axe found it).
    const note = q('[data-fd-other-note]')!;
    expect(note.className).toContain('text-text');
    expect(note.className).not.toContain('text-warn-text');
    expect(note.querySelector('svg')!.getAttribute('class')).toContain('text-warn-text');
    expect(box()).not.toBeNull();
    expect(document.body.textContent).toContain('This is another directory, and I want the folder to be it');
    expect(document.body.textContent).toContain('The last apply is forgotten (Undo last fix isn’t possible afterwards).');
    expect(applyBtn().textContent).toBe('Use this directory');
    expect(applyBtn()).toBeDisabled();
    expect(await axeReal(other.baseElement)).toEqual([]);
    fireEvent.click(box()!);
    expect(applyBtn()).toBeEnabled();
    fireEvent.click(box()!);
    expect(applyBtn()).toBeDisabled();
    fireEvent.click(box()!);
    fireEvent.click(applyBtn());
    await advance();
    expect(posts(other.sent, 'apply').map((s) => s.body)).toEqual([{ plan_hash: 'rc-1', confirm_different_directory: true }]);
  });

  it('nothing changed: Apply stays off', async () => {
    await open({ preview: () => json(identityCheck({ changed: false })) });
    expect(applyBtn()).toBeDisabled();
  });

  it('a 409 shows the refusal and Check again reads it again', async () => {
    const { sent } = await open({ apply: () => json({ error: 'the folder changed since the preview' }, 409) });
    fireEvent.click(applyBtn());
    await advance();
    expect(q('[data-fd-op] [role="alert"]')!.textContent).toBe('the folder changed since the preview');
    expect(applyBtn()).toBeDisabled();
    const again = q<HTMLButtonElement>('[data-fd-repreview]')!;
    expect(again.textContent).toBe('Check again');
    fireEvent.click(again);
    await advance();
    expect(posts(sent, 'preview')).toHaveLength(2);
    expect(q('[data-fd-op] [role="alert"]')).toBeNull();
    expect(applyBtn()).toBeEnabled();
  });

  it('impersonating: opened anyway, it sends nothing and says why; Apply is off', async () => {
    // R36: the check is a POST the Hub refuses (the ⋯ menu's Re-check identity… is off too).
    const { sent } = await open({ impersonating: true });
    await advance(1000);
    expect(posts(sent, 'preview')).toHaveLength(0);
    expect(q('[data-fd-plan] [data-fd-readonly]')!.textContent).toBe(READ_ONLY_REASON);
    expect(applyBtn()).toBeDisabled();
    expect(q('[data-fd-actions]')!.textContent).toContain(READ_ONLY_REASON);
    expect(sent.filter((s) => s.method !== 'GET')).toEqual([]);
  });

  it('a refused check shows inline and Apply stays off', async () => {
    await open({ preview: () => refused403() });
    expect(q('[data-fd-plan] [role="alert"]')!.textContent).toContain(IMP_REFUSAL);
    expect(applyBtn()).toBeDisabled();
  });
});
