'use client';

/**
 * <SaveBar …>: the Settings tab's sticky save bar (data-ps-bar), the old
 * settings.js barHtml / barText as the mockup draws it, at the bottom of
 * the viewport:
 *
 * - the text (data-ps-bar-text): "Saving — a reload can take up to 10
 *   seconds…" while a save runs, "No unsaved changes." without a draft,
 *   else what saving does (data-ps-effect, "Saving reloads Samba ·
 *   Home"), the records' lines (data-ps-records), the person-value
 *   changes (data-ps-changes) and "Fix the marked values first." while a
 *   value is marked;
 * - the blocking error (data-ps-bar-error): the server's refusal, or
 *   "Fix the marked values first." after a refused Save click; a 409
 *   offers *Reload* (data-action="reload");
 * - *Discard* (data-action="discard") and *Save* (data-action="save", the
 *   form's submit). On the phone the bar spans the width, with two equal
 *   buttons.
 *
 * The buttons keep their nodes (only their label and disabled change),
 * and a preview never disables them: a preview finishing while the admin
 * clicks never swallows the click.
 */
import * as React from 'react';
import { Button, cn } from '@portcullis/ui';

export const FIX_FIRST = 'Fix the marked values first.';

export interface SaveBarProps {
  /** The draft has something to save. */
  dirty: boolean;
  saving: boolean;
  /** What saving does (effectText). */
  effect: string;
  /** The records' lines of the current preview. */
  records: string[];
  /** Who gets a new value (changesText; '' for none). */
  changes: string;
  /** A value is marked (a client-side check failed): Save is refused. */
  blocked: boolean;
  /** The bar's own error ('' for none). */
  error: string;
  /** The last refusal was a 409: offer Reload. */
  stale?: boolean;
  onDiscard: () => void;
  onReload?: () => void;
}

export function SaveBar({ dirty, saving, effect, records, changes, blocked, error, stale, onDiscard, onReload }: SaveBarProps) {
  return (
    <div
      data-ps-bar=""
      aria-busy={saving ? 'true' : 'false'}
      className={cn(
        'sticky bottom-0 z-10 -mx-4 mt-4 flex flex-col items-stretch gap-3 rounded-t-xl border border-x-0 border-t-2 border-border border-t-accent bg-surface px-4 pb-4 pt-3 shadow-lg',
        'md:mx-0 md:flex-row md:items-center md:rounded-t-lg md:border-x md:pb-3',
      )}
    >
      <div data-ps-bar-text="" aria-live="polite" className="min-w-0 flex-1 text-sm">
        {saving ? (
          <div className="font-semibold">Saving — a reload can take up to 10 seconds…</div>
        ) : !dirty ? (
          <div className="text-text-muted">No unsaved changes.</div>
        ) : (
          <>
            <div data-ps-effect="" className="font-semibold">
              {effect}
            </div>
            {records.length > 0 && (
              <ul data-ps-records="" className="mt-0.5 list-disc pl-5 text-xs text-text-muted">
                {records.map((l, i) => (
                  <li key={i}>{l}</li>
                ))}
              </ul>
            )}
            {changes && (
              <div data-ps-changes="" className="text-xs text-text-muted">
                {changes}
              </div>
            )}
            {blocked && !error && <div className="text-xs text-danger-text">{FIX_FIRST}</div>}
          </>
        )}
        {error && (
          <div className="flex flex-wrap items-center gap-2">
            <span data-ps-bar-error="" role="alert" className="text-xs text-danger-text">
              {error}
            </span>
            {stale && onReload && (
              <Button type="button" variant="outline" size="sm" data-action="reload" onClick={onReload}>
                Reload
              </Button>
            )}
          </div>
        )}
      </div>
      <div className="flex gap-2">
        <Button
          write
          type="button"
          variant="outline"
          size="sm"
          data-action="discard"
          disabled={saving || !dirty}
          onClick={onDiscard}
          className="flex-1 md:flex-none"
        >
          Discard
        </Button>
        <Button write type="submit" size="sm" data-action="save" disabled={saving || !dirty} className="flex-1 md:flex-none">
          {saving ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </div>
  );
}
