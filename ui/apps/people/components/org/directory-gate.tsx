'use client';

/**
 * The shared GET /api/directory read's states for the Org chart and Setup
 * pages (the old load()/showOff words): loading, "Failed to load: <text>",
 * "The directory is temporarily unavailable." with the reason, else the
 * page with the view. Server text is text.
 */
import * as React from 'react';
import { Skeleton, useDirectory, type AnyDirectoryView } from '@portcullis/ui';

export function DirectoryGate({ children }: { children: (dir: AnyDirectoryView) => React.ReactNode }) {
  const q = useDirectory();
  if (q.isPending) {
    return (
      <div aria-busy="true" className="space-y-2">
        <span className="sr-only">Loading…</span>
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-2/3" />
      </div>
    );
  }
  if (q.isError) {
    return (
      <p role="alert" className="text-sm text-danger-text [overflow-wrap:anywhere]">
        Failed to load: {q.error.message}
      </p>
    );
  }
  const dir = q.data;
  if (!dir.available) {
    return (
      <p role="alert" className="text-sm text-danger-text [overflow-wrap:anywhere]">
        The directory is temporarily unavailable. <span className="text-text-muted">{dir.reason || ''}</span>
      </p>
    );
  }
  return <>{children(dir)}</>;
}
