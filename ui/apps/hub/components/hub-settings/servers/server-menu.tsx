'use client';

/**
 * <ServerMenu server onRevoke onRemove> (a worker's or cluster node's ⋯;
 * was the row's Revoke… and Remove… buttons in web/servers.js listHtml;
 * never on the primary, the caller leaves it out): Revoke… (lost or
 * stolen) (data-srv-act="revoke", not on a revoked server), a separator
 * and a red Remove… (data-srv-act="remove"). Both carry the lock icon: a
 * fresh sign-in follows (Task 7). A dropdown at md and up; below md a
 * bottom sheet with 44 px rows.
 *
 * Both are writes, off with READ_ONLY_REASON while impersonating, and
 * then call nothing. The callbacks are the caller's (Task 7's dialogs).
 *
 * A picked item's callback runs once the menu (or the sheet) has closed
 * and handed the focus back to the ⋯ button (onCloseAutoFocus), so the
 * dialog it opens returns the focus there when it closes (not to the
 * menu item, which is gone by then).
 */
import * as React from 'react';
import { Lock, MoreHorizontal } from 'lucide-react';
import type { ServerView } from '@portcullis/api';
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
import { isClusterNode, serverActions } from '../../../lib/hub-settings/servers/model';

export interface ServerMenuProps {
  server: ServerView;
  onRevoke?: () => void;
  onRemove?: () => void;
}

const ROW = 'min-h-[var(--pc-touch)]';
const REVOKE = 'Revoke… (lost or stolen)';
const REMOVE = 'Remove…';
const LOCK = <Lock className="h-4 w-4" aria-hidden="true" />;

export function ServerMenu({ server: s, onRevoke, onRemove }: ServerMenuProps) {
  const wide = useMediaQuery('(min-width: 768px)');
  const canWrite = useCanWrite();
  const [sheetOpen, setSheetOpen] = React.useState(false);
  const can = serverActions(s);
  const label = `More actions for ${s.id}`;
  const reason = !canWrite ? <span className="ml-2 text-xs text-text-muted">{READ_ONLY_REASON}</span> : null;
  // The picked callback, run once the focus is back on the ⋯ button.
  const picked = React.useRef<(() => void) | undefined>(undefined);
  const opener = React.useRef<HTMLButtonElement>(null);
  const pick = (f?: () => void) => {
    if (canWrite) picked.current = f;
  };
  const runPicked = () => {
    const f = picked.current;
    picked.current = undefined;
    // After the focus scope's own return to the ⋯ button.
    if (f) window.setTimeout(f, 0);
  };

  if (wide) {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" aria-label={label} style={{ minWidth: 'var(--pc-touch)' }}>
            <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" onCloseAutoFocus={runPicked}>
          {can.revoke ? (
            <>
              <DropdownMenuItem disabled={!canWrite} className={ROW} onSelect={() => pick(onRevoke)} data-srv-act="revoke">
                {LOCK}
                {REVOKE}
                {reason}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          ) : null}
          <DropdownMenuItem
            disabled={!canWrite}
            className={cn(ROW, 'text-danger-text')}
            onSelect={() => pick(onRemove)}
            data-srv-act="remove"
          >
            {LOCK}
            {REMOVE}
            {reason}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  const run = (f?: () => void) => {
    pick(f);
    setSheetOpen(false);
  };
  return (
    <>
      <Button
        ref={opener}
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
        <SheetContent
          side="bottom"
          className="space-y-1 pb-8 pt-6"
          // The sheet has no Radix trigger: the focus goes back to ⋯ by hand.
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            opener.current?.focus();
            runPicked();
          }}
        >
          <div className="pr-12">
            <SheetTitle className="text-base [overflow-wrap:anywhere]">{s.name || s.id}</SheetTitle>
            <SheetDescription className="[overflow-wrap:anywhere]">
              {s.id} · {isClusterNode(s) ? 'cluster node' : 'worker'}
            </SheetDescription>
          </div>
          {can.revoke ? (
            <>
              <Button write variant="ghost" className={cn(ROW, 'w-full justify-start')} data-srv-act="revoke" onClick={() => run(onRevoke)}>
                {LOCK}
                {REVOKE}
              </Button>
              <hr className="my-1 border-border" />
            </>
          ) : null}
          <Button
            write
            variant="ghost"
            className={cn(ROW, 'w-full justify-start text-danger-text')}
            data-srv-act="remove"
            onClick={() => run(onRemove)}
          >
            {LOCK}
            {REMOVE}
          </Button>
        </SheetContent>
      </Sheet>
    </>
  );
}
