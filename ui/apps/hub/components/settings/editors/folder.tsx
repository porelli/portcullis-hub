'use client';

/**
 * <FolderPick o value onChoose onUseDefault>: a path option's shared
 * folder (data-folder-pick data-key="<key>"): the current one, "Photos
 * (/srv/photos)" ("Custom path" for a path of its own), *Change…*
 * (data-action="folder-change", "Choose a shared folder…" for a
 * folder-only field without one) opening the folders of GET
 * /api/folders, and *Use the default* (data-action="use-default", back
 * to the template's path; never for a folder-only field).
 *
 * The pick only says what the admin chose: the Hub refuses folder values
 * through the settings save, so the caller runs the folder assignment
 * (the old openFolderAssign) with the id given to onChoose.
 */
import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, unwrap, type FolderView, type FoldersList } from '@portcullis/api';
import { Button, Mono, cn } from '@portcullis/ui';
import { type EditorOption, labelOf, useEditorOff } from './option-field';

/** "folder:<id>[/<sub>]" → {id, sub}, else null (the old folderRefOf). */
export function folderRefOf(v: unknown): { id: string; sub: string } | null {
  const m = typeof v === 'string' ? /^folder:([a-z][a-z0-9-]{0,30})(?:\/(.+))?$/.exec(v) : null;
  return m ? { id: m[1]!, sub: m[2] || '' } : null;
}

/** GET /api/folders: the shared folders. */
export function useFolders() {
  return useQuery({
    queryKey: ['folders'],
    queryFn: async (): Promise<FolderView[]> => (await unwrap<FoldersList>(await api.GET('/api/folders', {}))).folders || [],
  });
}

export interface FolderPickProps {
  o: Pick<EditorOption, 'key' | 'label' | 'folder_only'>;
  /** The stored value: "folder:<id>[/<sub>]", a path, or none. */
  value: unknown;
  onChoose: (folder: string) => void;
  /** Back to the template's path (leaving the folder); no button without it. */
  onUseDefault?: () => void;
  disabled?: boolean;
  className?: string;
}

export function FolderPick({ o, value, onChoose, onUseDefault, disabled, className }: FolderPickProps) {
  const off = useEditorOff(disabled);
  const folders = useFolders();
  const [open, setOpen] = React.useState(false);
  const listId = React.useId();
  const ref = folderRefOf(value);
  const fs = folders.data || [];
  if (folders.isPending) return null;
  if (!ref && !fs.length) {
    return o.folder_only ? (
      <div data-folder-pick="" data-key={o.key} className="text-sm text-text-muted">
        Add a shared folder under Settings → Storage first.
      </div>
    ) : null;
  }
  const f = ref ? fs.find((x) => x.id === ref.id) : undefined;
  const name = labelOf(o);
  return (
    <div data-folder-pick="" data-key={o.key} className={cn('flex min-w-0 flex-col gap-2', className)}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 break-words text-sm">
          {ref && f && (
            <>
              <strong>{f.name}</strong> (<Mono>{f.path + (ref.sub ? '/' + ref.sub : '')}</Mono>)
            </>
          )}
          {ref && !f && (
            <>
              <Mono>{ref.id}</Mono> (missing)
            </>
          )}
          {!ref && !o.folder_only && 'Custom path'}
        </span>
        <Button
          write
          type="button"
          variant="outline"
          size="sm"
          data-action="folder-change"
          data-key={o.key}
          aria-expanded={open}
          aria-controls={listId}
          disabled={off}
          onClick={() => setOpen((x) => !x)}
        >
          {ref || !o.folder_only ? 'Change…' : 'Choose a shared folder…'}
        </Button>
        {ref && !o.folder_only && onUseDefault && (
          <Button write type="button" variant="outline" size="sm" data-action="use-default" data-key={o.key} disabled={off} onClick={onUseDefault}>
            Use the default
          </Button>
        )}
      </div>
      <div id={listId} hidden={!open}>
        {open && (
          <div className="flex flex-col gap-2 rounded border border-border p-2">
            <ul aria-label={'Shared folders for ' + name} className="flex flex-col gap-1">
              {fs.map((x) => (
                <li key={x.id}>
                  <Button
                    write
                    type="button"
                    variant="ghost"
                    data-folder-choose={x.id}
                    disabled={off}
                    aria-current={ref && ref.id === x.id ? true : undefined}
                    className="h-auto w-full flex-wrap justify-start whitespace-normal text-left"
                    onClick={() => {
                      setOpen(false);
                      onChoose(x.id);
                    }}
                  >
                    <span>Shared folder: {x.name}</span>
                    <Mono className="text-text-muted">{x.path}</Mono>
                  </Button>
                </li>
              ))}
            </ul>
            <div>
              <Button type="button" variant="outline" size="sm" onClick={() => setOpen(false)}>
                Cancel
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
