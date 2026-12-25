'use client';

/**
 * <FolderMenu folder onRecheck onUndo onRemove> (a shared folder's ⋯; was
 * the row's Re-check identity…, Undo last fix… and Remove buttons in
 * web/folders.js draw()): Re-check identity… (data-fd-recheck), Undo last
 * fix… (data-fd-undo, only when last_apply.snapshot is set), a separator
 * and a red Remove… (data-fd-remove). A dropdown at md and up; below md a
 * bottom sheet with 44 px rows.
 *
 * All three are writes, off with READ_ONLY_REASON while impersonating:
 * Remove, and (R36) Re-check and Undo too, whose previews are POSTs the
 * Hub refuses while impersonating.
 * The callbacks are the caller's (Tasks 5–6 open the dialogs).
 */
import * as React from 'react';
import { MoreHorizontal, ScanSearch, Trash2, Undo2 } from 'lucide-react';
import type { FolderView } from '@portcullis/api';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  READ_ONLY_REASON,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  cn,
  useCanWrite,
  useMediaQuery,
} from '@portcullis/ui';

export interface FolderMenuProps {
  folder: Pick<FolderView, 'id' | 'name' | 'last_apply'>;
  onRecheck?: () => void;
  onUndo?: () => void;
  onRemove?: () => void;
}

const ROW = 'min-h-[var(--pc-touch)]';

export function FolderMenu({ folder, onRecheck, onUndo, onRemove }: FolderMenuProps) {
  const wide = useMediaQuery('(min-width: 768px)');
  const canWrite = useCanWrite();
  const [sheetOpen, setSheetOpen] = React.useState(false);
  const { id, name } = folder;
  const canUndo = !!folder.last_apply?.snapshot;
  const label = `More actions for ${name}`;
  const reason = !canWrite ? <span className="ml-2 text-xs text-text-muted">{READ_ONLY_REASON}</span> : null;

  if (wide) {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" aria-label={label} style={{ minWidth: 'var(--pc-touch)' }}>
            <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem disabled={!canWrite} className={ROW} onSelect={() => onRecheck?.()} data-fd-recheck={id}>
            <ScanSearch className="h-4 w-4" aria-hidden="true" />
            Re-check identity…
            {reason}
          </DropdownMenuItem>
          {canUndo ? (
            <DropdownMenuItem disabled={!canWrite} className={ROW} onSelect={() => onUndo?.()} data-fd-undo={id}>
              <Undo2 className="h-4 w-4" aria-hidden="true" />
              Undo last fix…
              {reason}
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={!canWrite}
            className={cn(ROW, 'text-danger-text')}
            onSelect={() => onRemove?.()}
            data-fd-remove={id}
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            Remove…
            {reason}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  const run = (f?: () => void) => () => {
    setSheetOpen(false);
    f?.();
  };
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        aria-label={label}
        aria-expanded={sheetOpen}
        style={{ minWidth: 'var(--pc-touch)' }}
        onClick={() => setSheetOpen(true)}
      >
        <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
      </Button>
      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent side="bottom" className="space-y-1 pb-8 pt-6">
          <div className="pr-12">
            <SheetTitle className="text-base [overflow-wrap:anywhere]">{name}</SheetTitle>
            <SheetDescription>Settings → Storage → Shared folders</SheetDescription>
          </div>
          <Button write variant="ghost" className={cn(ROW, 'w-full justify-start')} data-fd-recheck={id} onClick={run(onRecheck)}>
            <ScanSearch className="h-4 w-4" aria-hidden="true" />
            Re-check identity…
          </Button>
          {canUndo ? (
            <Button write variant="ghost" className={cn(ROW, 'w-full justify-start')} data-fd-undo={id} onClick={run(onUndo)}>
              <Undo2 className="h-4 w-4" aria-hidden="true" />
              Undo last fix…
            </Button>
          ) : null}
          <hr className="my-1 border-border" />
          <Button
            write
            variant="ghost"
            className={cn(ROW, 'w-full justify-start text-danger-text')}
            data-fd-remove={id}
            onClick={run(onRemove)}
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            Remove…
          </Button>
        </SheetContent>
      </Sheet>
    </>
  );
}
