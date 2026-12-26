'use client';

/**
 * One person in the org chart (the old renderOrg's label()): a 44 px link
 * to their page (data-act="open-user", data-user), the display name muted,
 * a note ("3 reports", "reports to ines") and, in a loop, the amber
 * "manager loop" tag with its word on the page (no title needed).
 */
import Link from 'next/link';
import { TriangleAlert } from 'lucide-react';
import { personHref } from '@portcullis/ui';

export type OrgNodeProps = {
  username: string;
  display?: string;
  note?: string;
  loop?: boolean;
};

export function OrgNode({ username, display, note, loop }: OrgNodeProps) {
  return (
    <span className="inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-2 gap-y-0.5">
      <Link
        href={personHref(username)}
        data-act="open-user"
        data-user={username}
        className="inline-flex items-center font-mono text-sm text-accent underline-offset-2 hover:underline [overflow-wrap:anywhere] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
        style={{ minHeight: 'var(--pc-touch)' }}
      >
        {username}
      </Link>
      {display ? <span className="min-w-0 text-sm text-text-muted [overflow-wrap:anywhere]">{display}</span> : null}
      {note ? <span className="text-xs text-text-muted [overflow-wrap:anywhere]">{note}</span> : null}
      {loop ? (
        <span className="inline-flex items-center gap-1 rounded border border-warn px-1.5 py-0.5 text-xs font-medium text-warn-text">
          <TriangleAlert className="h-3.5 w-3.5" aria-hidden="true" />
          manager loop
        </span>
      ) : null}
    </span>
  );
}
