'use client';

/**
 * <CardFooter changes onSave onDiscard saving? fresh? error? retry? stale?
 * saveLabel? extra? words?>: a Settings card's save bar (mockup notes,
 * choice 3; the mockups' `cfoot`):
 *
 *   - the words (`words ?? changesWords(changes)`, data-card-changes, with
 *     the dot icon while dirty), then `extra`, Discard (outline) and Save
 *     (saveLabel, default "Save"): both <Button write>, both off at 0
 *     changes or while saving;
 *   - fresh: Save carries the lock icon and an sr-only "(needs a fresh
 *     sign-in)"; its click runs onSave synchronously, and onSave starts
 *     useFreshThen() itself (Review Focus 4: the sign-in window opens
 *     inside the click). A cancelled sign-in is the card's to ignore: it
 *     keeps its draft and shows nothing;
 *   - error (a Refusal) inline under the footer, role="alert", never a
 *     toast: in_use → <InUseNote>, fresh_auth_required → Plan 6's
 *     <FreshNote> (its retry: `retry`, else onSave), anything else its text;
 *   - stale: the amber "Changed elsewhere since you started: Discard to
 *     load the new values."
 */
import * as React from 'react';
import { Circle, Lock } from 'lucide-react';
import { Button } from '@portcullis/ui';
import { FreshNote } from '../ssh/fresh-note';
import { InUseNote } from './in-use-note';
import { changesWords } from '../../lib/hub-settings/draft';
import { isFreshNeeded, isInUse, type Refusal } from '../../lib/hub-settings/refusal';
import type { FreshOptions } from '../../lib/access/fresh';

export const STALE_TEXT = 'Changed elsewhere since you started: Discard to load the new values.';

export interface CardFooterProps {
  /** The draft's change count (useCardDraft().changes). */
  changes: number;
  /** Called synchronously from the Save click (start useFreshThen() here for a fresh card). */
  onSave: () => void;
  onDiscard: () => void;
  saving?: boolean;
  /** The save needs a fresh sign-in: the lock icon on Save. */
  fresh?: boolean;
  /** The last save's refusal, shown inline. */
  error?: Refusal | null;
  /** A fresh_auth_required refusal's retry (useFreshRetry's); default: onSave. */
  retry?: (opts?: FreshOptions) => Promise<unknown>;
  /** The server's value changed while the card was dirty (useCardDraft().stale). */
  stale?: boolean;
  saveLabel?: string;
  /** Shown between the words and Discard. */
  extra?: React.ReactNode;
  /** The card's own words instead of the count (e.g. "SSH access switched on"). */
  words?: string;
}

/** A refusal inline: in use, fresh needed, or its text. */
function RefusalNote({ error, retry }: { error: Refusal; retry: (opts?: FreshOptions) => Promise<unknown> }) {
  if (isInUse(error)) return <InUseNote refusal={error} />;
  if (isFreshNeeded(error)) {
    return (
      <div role="alert">
        <FreshNote retry={retry} />
      </div>
    );
  }
  return (
    <p role="alert" className="text-sm text-danger-text">
      {error.text}
    </p>
  );
}

export function CardFooter({
  changes,
  onSave,
  onDiscard,
  saving = false,
  fresh = false,
  error,
  retry,
  stale = false,
  saveLabel = 'Save',
  extra,
  words,
}: CardFooterProps) {
  const dirty = changes > 0;
  const off = !dirty || saving;
  const retryOr = retry ?? (() => Promise.resolve(onSave()));
  return (
    <div className="space-y-2">
      <div className="cf flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
        <span data-card-changes="" className="mr-auto inline-flex items-center gap-1.5 text-sm text-text-muted">
          {dirty ? <Circle className="h-2.5 w-2.5 fill-current text-accent" aria-hidden="true" /> : null}
          {words ?? changesWords(changes)}
        </span>
        {extra}
        <Button write type="button" variant="outline" size="sm" disabled={off} onClick={onDiscard}>
          Discard
        </Button>
        <Button write type="button" size="sm" disabled={off} onClick={() => onSave()}>
          {fresh ? <Lock className="h-4 w-4" aria-hidden="true" /> : null}
          {saveLabel}
          {fresh ? ' ' : null}
          {fresh ? <span className="sr-only">(needs a fresh sign-in)</span> : null}
        </Button>
      </div>
      {error ? <RefusalNote error={error} retry={retryOr} /> : null}
      {stale ? <p className="text-sm text-warn-text">{STALE_TEXT}</p> : null}
    </div>
  );
}
