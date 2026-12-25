'use client';

/**
 * The Storage section (Plan 7c; the contract is in ../sections.tsx): the
 * old mount root #folders-root holding its one card, <FoldersCard> (so no
 * jump links). The header's status line is storageStatus() of the folders
 * read: "3 shared folders on 2 servers · 5 apps use them", "No shared
 * folders" when there are none. The card's Add and Edit… open
 * <FolderSheet> (new, or that folder's id); its ⋯ menu's Re-check
 * identity…, Undo last fix… and Remove… open the Hub shell's folder
 * dialogs (useFolderDialogs).
 *
 * Without a QueryClientProvider (only the shell's registry test) it draws
 * the bare root.
 */
import * as React from 'react';
import { QueryClientContext } from '@tanstack/react-query';
import type { FolderView } from '@portcullis/api';
import type { SectionProps } from '../sections';
import { useSectionStatus } from '../section-status';
import { FoldersCard } from '../storage/folders-card';
import { FolderSheet } from '../storage/folder-sheet';
import { useFolderDialogs } from '../storage/folder-dialogs';
import { useFolders } from '../../../lib/hub-settings/storage/queries';

const n = (k: number, one: string, many: string) => `${k.toLocaleString('en-US')} ${k === 1 ? one : many}`;

/** The header's status line: the folders, the servers they sit on and the apps that use them (distinct instances). */
export function storageStatus(folders: readonly FolderView[]): string {
  if (!folders.length) return 'No shared folders';
  const servers = new Set(folders.map((f) => f.server || 'primary'));
  const apps = new Set(folders.flatMap((f) => f.uses.map((u) => u.instance)));
  const them = folders.length === 1 ? 'it' : 'them';
  const use =
    apps.size === 0 ? `no apps use ${them}` : apps.size === 1 ? `1 app uses ${them}` : `${n(apps.size, 'app', 'apps')} use ${them}`;
  return `${n(folders.length, 'shared folder', 'shared folders')} on ${n(servers.size, 'server', 'servers')} · ${use}`;
}

export function StorageSection(props: SectionProps) {
  // The app always has the provider; the shell's registry test renders without one (the root only).
  const qc = React.useContext(QueryClientContext);
  if (!qc) return <div id="folders-root" />;
  return <StorageBody {...props} />;
}

/** The open Add (no id) or Edit (the folder's id) sheet. */
type SheetFor = { id?: string };

function StorageBody(_props: SectionProps) {
  const q = useFolders();
  const [sheet, setSheet] = React.useState<SheetFor | null>(null);
  const dialogs = useFolderDialogs();
  useSectionStatus(q.data ? storageStatus(q.data) : q.isError ? "The shared folders couldn't be loaded" : undefined);
  return (
    <div id="folders-root" className="min-w-0">
      <FoldersCard
        onAdd={() => setSheet({})}
        onEdit={(f) => setSheet({ id: f.id })}
        onRecheck={(f) => dialogs.recheck(f.id)}
        onUndo={(f) => dialogs.undo(f.id)}
        onRemove={(f) => dialogs.remove(f)}
      />
      {sheet ? <FolderSheet key={sheet.id ?? ''} id={sheet.id} onClose={() => setSheet(null)} /> : null}
    </div>
  );
}
