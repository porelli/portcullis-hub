'use client';

/**
 * <CardFooter changes onSave onDiscard saving? fresh? error? retry? stale? invalid?
 * saveLabel? discardLabel? saveProps? discardProps? extra? words?>: a
 * Settings card's save bar (mockup notes, choice 3; the mockups' `cfoot`):
 *
 *   - the words (`words ?? changesWords(changes)`, data-card-changes, with
 *     the dot icon while dirty), then `extra`, Discard (outline,
 *     discardLabel, default "Discard") and Save (saveLabel, default
 *     "Save"): both <Button write>, both disabled at 0 changes; while
 *     saving both are aria-disabled with their clicks ignored (not
 *     disabled: the focus stays on the clicked one). saveProps /
 *     discardProps carry a sub-plan's hooks (data-* and id only);
 *   - fresh: Save carries the lock icon and an sr-only "(needs a fresh
 *     sign-in)"; its click runs onSave synchronously, and onSave starts
 *     useFreshThen() itself (Review Focus 4: the sign-in window opens
 *     inside the click). A cancelled sign-in is the card's to ignore: it
 *     keeps its draft and shows nothing;
 *   - error (a Refusal) inline under the footer, role="alert", never a
 *     toast: in_use → <InUseNote>, anything else its text;
 *     fresh_auth_required adds Plan 6's <FreshNote> under it when there is
 *     a retry (`retry`, or onSave on a fresh card);
 *   - invalid: Save is off, nothing else shown (the card says why next to
 *     the field, e.g. the Sign-in limits' bounds);
 *   - stale: Save is off and the amber "Changed elsewhere since you
 *     started: Discard to load the new values." shows (role="status").
 */
import * as React from 'react';
import { Circle, Lock } from 'lucide-react';
import { Button } from '@portcullis/ui';
import { FreshNote } from '../ssh/fresh-note';
import { InUseNote } from './in-use-note';
import { hookProps, type HookProps } from './hook-props';
import { changesWords } from '../../lib/hub-settings/draft';
import { isFreshNeeded, isInUse, type Refusal } from '../../lib/hub-settings/refusal';
import type { FreshOptions } from '../../lib/access/fresh';

const BUSY_CLASS = 'aria-disabled:cursor-wait aria-disabled:opacity-50';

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
  /**
   * A fresh_auth_required refusal's retry (useFreshRetry's), behind
   * <FreshNote>'s "Confirm with a fresh sign-in". Without it, a fresh card
   * retries with onSave (which asks for a proof); any other card shows the
   * refusal's text only: nothing is ever re-sent without a proof.
   */
  retry?: (opts?: FreshOptions) => Promise<unknown>;
  /** A key the admin changed also changed elsewhere (useCardDraft().stale): Save is off, Discard loads the new values. */
  stale?: boolean;
  /** The draft can't be saved as it is (the card shows why next to its field): Save is off. */
  invalid?: boolean;
  saveLabel?: string;
  /** Discard's words (default "Discard"). */
  discardLabel?: string;
  /** Hooks on Save: data-* attributes and an id only. */
  saveProps?: HookProps;
  /** Hooks on Discard: data-* attributes and an id only. */
  discardProps?: HookProps;
  /** Shown between the words and Discard. */
  extra?: React.ReactNode;
  /** The card's own words instead of the count (e.g. "SSH access switched on"). */
  words?: string;
}

/**
 * A refusal inline: in use, or its text (role="alert" on this line only);
 * a fresh-needed one with a retry adds Plan 6's <FreshNote> under it.
 */
function RefusalNote({ error, retry }: { error: Refusal; retry?: (opts?: FreshOptions) => Promise<unknown> }) {
  if (isInUse(error)) return <InUseNote refusal={error} />;
  return (
    <div className="space-y-2">
      <p role="alert" className="text-sm text-danger-text">
        {error.text}
      </p>
      {isFreshNeeded(error) && retry ? <FreshNote retry={retry} /> : null}
    </div>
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
  invalid = false,
  saveLabel = 'Save',
  discardLabel = 'Discard',
  saveProps,
  discardProps,
  extra,
  words,
}: CardFooterProps) {
  const dirty = changes > 0;
  // No changes (or a stale Save): natively disabled. Saving: aria-disabled
  // with the clicks ignored, so the focus stays on the clicked button.
  const busy = dirty && saving;
  const saveOff = !dirty || ((stale || invalid) && !saving);
  const busyProps = busy ? { 'aria-disabled': true as const } : {};
  // Only a fresh card's onSave asks for a proof: anything else would re-send without one.
  const retryOr = retry ?? (fresh ? () => Promise.resolve(onSave()) : undefined);
  return (
    <div className="space-y-2">
      <div className="cf flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
        <span data-card-changes="" className="mr-auto inline-flex items-center gap-1.5 text-sm text-text-muted">
          {dirty ? <Circle className="h-2.5 w-2.5 fill-current text-accent" aria-hidden="true" /> : null}
          {words ?? changesWords(changes)}
        </span>
        {extra}
        <Button
          {...(discardProps ? hookProps(discardProps) : {})}
          write
          type="button"
          variant="outline"
          size="sm"
          disabled={!dirty}
          {...busyProps}
          onClick={() => {
            if (!busy) onDiscard();
          }}
          className={BUSY_CLASS}
        >
          {discardLabel}
        </Button>
        <Button
          {...(saveProps ? hookProps(saveProps) : {})}
          write
          type="button"
          size="sm"
          disabled={saveOff}
          {...busyProps}
          onClick={() => {
            if (!busy) onSave();
          }}
          className={BUSY_CLASS}
        >
          {fresh ? <Lock className="h-4 w-4" aria-hidden="true" /> : null}
          {saveLabel}
          {fresh ? ' ' : null}
          {fresh ? <span className="sr-only">(needs a fresh sign-in)</span> : null}
        </Button>
      </div>
      {error ? <RefusalNote error={error} retry={retryOr} /> : null}
      {stale ? (
        <p role="status" className="text-sm text-warn-text">
          {STALE_TEXT}
        </p>
      ) : null}
    </div>
  );
}
