'use client';

/**
 * <DomainMenu name onReplace onRemove> (the ⋯ of an added domain; was the
 * row's Replace token and Remove buttons): Replace token…
 * (data-domain-token) and a red Remove… (data-domain-delete). A dropdown
 * at md and up; below md a bottom sheet with 44 px rows. Both items are
 * writes: off while impersonating, with READ_ONLY_REASON.
 */
import * as React from 'react';
import { KeyRound, MoreHorizontal, Trash2 } from 'lucide-react';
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

export interface DomainMenuProps {
  name: string;
  onReplace: () => void;
  onRemove: () => void;
}

const ROW = 'min-h-[var(--pc-touch)]';

export function DomainMenu({ name, onReplace, onRemove }: DomainMenuProps) {
  const wide = useMediaQuery('(min-width: 768px)');
  const canWrite = useCanWrite();
  const [sheetOpen, setSheetOpen] = React.useState(false);
  const label = `More actions for ${name}`;
  const blocked = !canWrite && <span className="ml-2 text-xs text-text-muted">{READ_ONLY_REASON}</span>;

  if (wide) {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" aria-label={label} style={{ minWidth: 'var(--pc-touch)' }}>
            <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem disabled={!canWrite} className={ROW} onSelect={onReplace} data-domain-token={name}>
            <KeyRound className="h-4 w-4" aria-hidden="true" />
            Replace token…{blocked}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={!canWrite}
            className={cn(ROW, 'text-danger-text')}
            onSelect={onRemove}
            data-domain-delete={name}
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            Remove…{blocked}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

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
            <SheetDescription>Settings → Network → Domains</SheetDescription>
          </div>
          <Button
            write
            variant="ghost"
            className={cn(ROW, 'w-full justify-start')}
            data-domain-token={name}
            onClick={() => {
              setSheetOpen(false);
              onReplace();
            }}
          >
            <KeyRound className="h-4 w-4" aria-hidden="true" />
            Replace token…
          </Button>
          <hr className="my-1 border-border" />
          <Button
            write
            variant="ghost"
            className={cn(ROW, 'w-full justify-start text-danger-text')}
            data-domain-delete={name}
            onClick={() => {
              setSheetOpen(false);
              onRemove();
            }}
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            Remove…
          </Button>
        </SheetContent>
      </Sheet>
    </>
  );
}
