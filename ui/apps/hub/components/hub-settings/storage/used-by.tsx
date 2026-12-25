'use client';

/**
 * <UsedBy folder onGo?> (was web/folders.js usedByHtml; Storage mockup,
 * the Edit sheet's "Used by"): the folder's uses, read only. Assigning
 * happens in each app's Settings (a folder setting's "Shared folder"
 * choice), so there is no input of any kind here (TestFolderUsedByReadOnly).
 *
 * One line per use (data-fd-use="<instance>/<key>"): the instance as a
 * link (data-fd-goto) to /apps/instance/?id=<id>&tab=settings, then
 * "→ <label or key>", the subfolder in <Mono>, and "(read-only)" or
 * "(read/write)". onGo runs first (the sheet closes), then the link
 * navigates. No use: data-fd-usedby-none with NO_USES_TEXT. Every server
 * value is text.
 */
import * as React from 'react';
import Link from 'next/link';
import type { FolderView } from '@portcullis/api';
import { Mono } from '@portcullis/ui';
import { NO_USES_TEXT, folderUseWords } from '../../../lib/hub-settings/storage/model';

export const USED_BY_NOTE = 'To change or remove a use, open that app’s Settings.';

/** An instance's Settings tab. */
export const settingsHref = (instance: string) => `/apps/instance/?id=${encodeURIComponent(instance)}&tab=settings`;

export function UsedBy({ folder, onGo }: { folder: Pick<FolderView, 'uses'>; onGo?: () => void }) {
  const headId = React.useId();
  const uses = folder.uses || [];
  return (
    <section aria-labelledby={headId} className="space-y-1">
      <h3 id={headId} className="text-sm font-semibold">
        Used by
      </h3>
      {uses.length === 0 ? (
        <p data-fd-usedby-none="" className="text-sm text-text-muted">
          {NO_USES_TEXT}
        </p>
      ) : (
        <>
          <p className="text-sm text-text-muted">{USED_BY_NOTE}</p>
          <ul className="space-y-1">
            {uses.map((u) => {
              const w = folderUseWords(u);
              return (
                <li key={u.instance + '/' + u.key} data-fd-use={u.instance + '/' + u.key} className="text-sm [overflow-wrap:anywhere]">
                  <Link
                    href={settingsHref(u.instance)}
                    data-fd-goto=""
                    onClick={() => onGo?.()}
                    className="inline-flex items-center text-accent underline-offset-2 hover:underline"
                    style={{ minHeight: 'var(--pc-touch)' }}
                  >
                    {w.instance}
                  </Link>{' '}
                  → {w.setting}
                  {w.subpath ? (
                    <>
                      {' '}
                      <Mono className="text-xs">{w.subpath}</Mono>
                    </>
                  ) : null}{' '}
                  <span className="text-text-muted">({w.access})</span>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
