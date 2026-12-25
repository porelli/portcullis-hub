'use client';

/**
 * <FoldersCard> (was web/folders.js draw(); Storage mockup, folders_card):
 * Settings → Storage's one card (id "folders", data-fd-panel).
 *
 * - Desktop: a DataTable of Name (bold name, <Mono> id, the description),
 *   Server (data-fd-server: "primary" or the worker's name), Path, Group
 *   (gid) with an amber "adopted" badge, Apps (one line per use, or "no
 *   apps"), Last check (Hub time or "never", the last op's badge, a failed
 *   op's error as text) and the actions: Edit… (data-fd-edit, visible) and
 *   <FolderMenu>. Each row is data-fd-row="<id>".
 * - Below md: each folder is a card as drawn, Edit… and ⋯ visible.
 * - Empty: the mockup's empty state with Add a shared folder….
 * - A failed read: an inline alert with Try again, in place (ruling R8).
 *
 * Every server value is text (Review Focus 5). The actions are the
 * caller's callbacks (ruling R7: Tasks 4–6 open the sheet and dialogs).
 */
import * as React from 'react';
import { AlertTriangle, Plus } from 'lucide-react';
import type { ColumnDef } from '@tanstack/react-table';
import type { FolderView } from '@portcullis/api';
import { Badge, Button, DataTable, EmptyState, Mono, cn } from '@portcullis/ui';
import { folderUseWords, lastCheck, serverName, type Tone, type WordBadge } from '../../../lib/hub-settings/storage/model';
import { useFolders, useServersForFolders } from '../../../lib/hub-settings/storage/queries';
import { useHubTime } from '../../../lib/time/hub-time';
import { SectionError } from '../../access/section-error';
import { SettingsCard } from '../settings-card';
import { FolderMenu } from './folder-menu';

export const FOLDERS_SUB =
  'Host folders several apps use. Each folder gets its own group: its files get that group, setgid and a default ACL, so what one app writes the others can read (or write). Assigning apps is always previewed, a permissions snapshot is saved before anything changes, and the last apply can be undone. Removing a folder never deletes files.';
export const FOLDERS_FOOT =
  'Assigning a folder to an app happens in that app’s Settings tab (a folder setting’s “Shared folder” choice), always previewed first.';
export const EMPTY_TITLE = 'No shared folders yet';
export const EMPTY_TEXT = 'Add a host folder that several apps should use, like a photo library or a media folder.';
const ADD = 'Add a shared folder…';
/** The phone card's badge when the folder has no op and no scan (the mockup's). */
const NOT_CHECKED: WordBadge = { word: 'not checked', tone: 'neutral' };

const WRAP = '[overflow-wrap:anywhere]';

export interface FolderActions {
  onAdd?: () => void;
  onEdit?: (f: FolderView) => void;
  onRecheck?: (f: FolderView) => void;
  onUndo?: (f: FolderView) => void;
  onRemove?: (f: FolderView) => void;
}

const VARIANT: Record<Tone, 'success' | 'danger' | 'warn' | 'info' | 'secondary'> = {
  success: 'success',
  danger: 'danger',
  warn: 'warn',
  info: 'info',
  neutral: 'secondary',
};

function WordBadgeView({ b }: { b: WordBadge }) {
  return (
    <Badge variant={VARIANT[b.tone]} className="align-middle">
      {b.word}
    </Badge>
  );
}

/** A folder's uses, one line each ("immich → Library (read-only)"), or "no apps". */
function Uses({ f }: { f: FolderView }) {
  if (!f.uses.length) return <span className="text-sm text-text-muted">no apps</span>;
  return (
    <div data-fd-uses="" className="space-y-0.5 text-sm">
      {f.uses.map((u) => {
        const w = folderUseWords(u);
        return (
          <div key={u.instance + '/' + u.key} className={WRAP}>
            <Mono className="text-xs">{w.instance}</Mono> → {w.setting}
            {w.subpath ? (
              <>
                {' '}
                <Mono className="text-xs">{w.subpath}</Mono>
              </>
            ) : null}{' '}
            <span className="text-text-muted">({w.access})</span>
          </div>
        );
      })}
    </div>
  );
}

function ErrorLine({ text }: { text: string }) {
  return (
    <p className={cn('mt-1 flex items-start gap-1 text-xs text-danger-text', WRAP)}>
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0">{text}</span>
    </p>
  );
}

function EditButton({ f, onEdit, sm }: { f: FolderView; onEdit?: (f: FolderView) => void; sm?: boolean }) {
  return (
    <Button
      type="button"
      variant="outline"
      size={sm ? 'sm' : 'default'}
      data-fd-edit={f.id}
      onClick={() => onEdit?.(f)}
    >
      Edit…
    </Button>
  );
}

function Menu({ f, actions }: { f: FolderView; actions: FolderActions }) {
  return (
    <FolderMenu
      folder={f}
      onRecheck={() => actions.onRecheck?.(f)}
      onUndo={() => actions.onUndo?.(f)}
      onRemove={() => actions.onRemove?.(f)}
    />
  );
}

/** One folder as a phone card (the mockup's srow). */
export function FolderCard({ folder: f, server, actions = {} }: { folder: FolderView; server: string; actions?: FolderActions }) {
  const { short } = useHubTime();
  const lc = lastCheck(f, short);
  return (
    <div className="space-y-2 rounded-lg border border-border bg-surface p-3">
      <p data-fd-line="" className={cn('flex flex-wrap items-center gap-x-1 gap-y-1', WRAP)}>
        <b>{f.name}</b> <Mono className="text-xs text-text-muted">{f.id}</Mono> · <WordBadgeView b={lc.badge ?? NOT_CHECKED} />
      </p>
      <p data-fd-line="" className={cn('text-sm text-text-muted', WRAP)}>
        <Mono className={cn('text-xs', WRAP)}>{f.path}</Mono> on <span data-fd-server="">{server}</span>
      </p>
      <p data-fd-line="" className="text-sm text-text-muted">
        group {f.gid}
        {f.adopted ? ' (adopted)' : ''} · last check {lc.when}
      </p>
      {lc.error ? <ErrorLine text={lc.error} /> : null}
      <Uses f={f} />
      <div className="flex flex-wrap items-center gap-2">
        <EditButton f={f} onEdit={actions.onEdit} />
        <Menu f={f} actions={actions} />
      </div>
    </div>
  );
}

export function FoldersCard(actions: FolderActions) {
  const q = useFolders();
  const { short } = useHubTime();
  const list = q.data;
  const servers = useServersForFolders(!!list && list.some((f) => !!f.server));
  const srv = (f: FolderView) => serverName(f, servers.data?.servers);

  const addButton = (variant: 'outline' | 'default', sm: boolean) => (
    <Button write type="button" variant={variant} size={sm ? 'sm' : 'default'} data-fd-add="" onClick={() => actions.onAdd?.()}>
      <Plus className="h-4 w-4" aria-hidden="true" />
      {ADD}
    </Button>
  );

  const columns: ColumnDef<FolderView>[] = [
    {
      id: 'name',
      header: 'Name',
      cell: ({ row: { original: f } }) => (
        <div className={cn('min-w-0 max-w-[20rem]', WRAP)}>
          <b>{f.name}</b> <Mono className="text-xs text-text-muted">{f.id}</Mono>
          {f.description ? <p className="mt-0.5 text-xs text-text-muted">{f.description}</p> : null}
        </div>
      ),
    },
    {
      id: 'server',
      header: 'Server',
      cell: ({ row: { original: f } }) => (
        <span data-fd-server="" className="text-sm">
          {srv(f)}
        </span>
      ),
    },
    {
      id: 'path',
      header: 'Path',
      cell: ({ row: { original: f } }) => <Mono className={cn('block max-w-[16rem] text-xs', WRAP)}>{f.path}</Mono>,
    },
    {
      id: 'gid',
      header: 'Group (gid)',
      cell: ({ row: { original: f } }) => (
        <span className="whitespace-nowrap">
          <Mono className="text-xs">{f.gid}</Mono>
          {f.adopted ? (
            <>
              {' '}
              <Badge variant="warn" className="align-middle">
                adopted
              </Badge>
            </>
          ) : null}
        </span>
      ),
    },
    { id: 'apps', header: 'Apps', cell: ({ row: { original: f } }) => <Uses f={f} /> },
    {
      id: 'check',
      header: 'Last check',
      cell: ({ row: { original: f } }) => {
        const lc = lastCheck(f, short);
        return (
          <div className="text-sm">
            <span className={lc.when === 'never' ? 'text-text-muted' : undefined}>{lc.when}</span>
            {lc.badge ? (
              <>
                {' '}
                <WordBadgeView b={lc.badge} />
              </>
            ) : null}
            {lc.error ? <ErrorLine text={lc.error} /> : null}
          </div>
        );
      },
    },
    {
      id: 'actions',
      header: () => <span className="sr-only">Actions</span>,
      cell: ({ row: { original: f } }) => (
        <span className="inline-flex items-center gap-1 whitespace-nowrap">
          <EditButton f={f} onEdit={actions.onEdit} sm />
          <Menu f={f} actions={actions} />
        </span>
      ),
    },
  ];

  const empty = !!list && list.length === 0;
  let body: React.ReactNode;
  if (q.isError) {
    body = <SectionError what="shared folders" error={q.error} onRetry={() => void q.refetch()} />;
  } else if (!list) {
    body = <p className="text-sm text-text-muted">Loading the shared folders…</p>;
  } else if (empty) {
    body = (
      <EmptyState title={EMPTY_TITLE} description={EMPTY_TEXT}>
        {addButton('default', false)}
      </EmptyState>
    );
  } else {
    body = (
      <div className="space-y-3">
        <DataTable
          columns={columns}
          data={list}
          rowProps={(f) => ({ 'data-fd-row': f.id })}
          renderCard={(f) => <FolderCard folder={f} server={srv(f)} actions={actions} />}
        />
        <p className="text-xs text-text-muted">{FOLDERS_FOOT}</p>
      </div>
    );
  }

  return (
    <div data-fd-panel="">
      <SettingsCard
        id="folders"
        title="Shared folders"
        sub={empty ? undefined : FOLDERS_SUB}
        actions={list && !empty && !q.isError ? addButton('outline', true) : null}
      >
        {body}
      </SettingsCard>
    </div>
  );
}
