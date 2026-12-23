'use client';

/**
 * The Backups tab's inline panels' shared parts: the box (data-bk-panel's
 * content), the inline refusal and a restore's outcome (the old runRestore's
 * "Restored into <target>. Pre-restore backup: <archive>." plus warnings,
 * and Open <target> for a new instance).
 */
import * as React from 'react';
import Link from 'next/link';
import { Button, Mono } from '@portcullis/ui';
import { instanceHref } from '../../lib/updates/format';

export function PanelBox({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={label} className="space-y-3 rounded border border-border bg-surface-2 p-3 text-sm">
      {children}
    </div>
  );
}

export function Refusal({ text, id }: { text: string; id?: string }) {
  return text ? (
    <p role="alert" id={id} className="text-sm text-danger-text">
      {text}
    </p>
  ) : null;
}

export interface Restored {
  target: string;
  pre?: string;
  warnings: string[];
  asNew: boolean;
}

export function RestoredNote({ r }: { r: Restored }) {
  return (
    <div className="space-y-2" data-bk-restored="">
      <p>
        Restored into <Mono>{r.target}</Mono>.
        {r.pre && (
          <>
            {' '}
            Pre-restore backup: <Mono className="break-all">{r.pre}</Mono>.
          </>
        )}
      </p>
      {r.warnings.length > 0 && (
        <>
          <h4 className="font-semibold">Warnings</h4>
          <ul className="list-disc space-y-1 pl-5">
            {r.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </>
      )}
      {r.asNew && (
        <Button asChild variant="outline" size="sm">
          <Link href={instanceHref(r.target)} data-open-instance={r.target}>
            Open {r.target}
          </Link>
        </Button>
      )}
    </div>
  );
}

/** The panel's own Cancel (the old data-bk-cancel="1"). */
export const CancelButton = React.forwardRef<HTMLButtonElement, { onClick: () => void; disabled?: boolean }>(
  function CancelButton({ onClick, disabled }, ref) {
    return (
      <Button ref={ref} type="button" variant="outline" size="sm" data-bk-cancel="1" onClick={onClick} disabled={disabled}>
        Cancel
      </Button>
    );
  }
);
