'use client';

/**
 * <SyncStatus last> (#source-sync-status, was index.html loadSourceSync):
 * syncSummary's line with its state as a badge word (ok success,
 * incomplete warn, running… secondary: words, never colour alone), then
 * missingText as a red note when set. Hub time (useHubTime().short).
 * Everything is text: a source name or an app id is never markup.
 */
import { Badge } from '@portcullis/ui';
import { missingText, syncSummaryParts, type Last } from '../../../lib/hub-settings/sources/model';
import { useHubTime } from '../../../lib/time/hub-time';

/** Each state's badge (its word comes from syncSummaryParts). */
const STATE_VARIANT = {
  ok: 'success',
  incomplete: 'warn',
  running: 'secondary',
} as const;

export function SyncStatus({ last }: { last: Last }) {
  const { short } = useHubTime();
  const p = syncSummaryParts(last, short);
  const missing = missingText(last);
  const summary =
    p.state === 'none' ? (
      p.prefix
    ) : (
      <>
        {p.prefix}
        <Badge variant={STATE_VARIANT[p.state]} data-src-state={p.state} className="align-middle transition-none!">
          {p.word}
        </Badge>
        {p.rest}
      </>
    );
  return (
    <div id="source-sync-status" className="space-y-2 text-sm">
      {/* A div: the badge is one. */}
      <div data-src-summary="" className="break-words">
        {summary}
      </div>
      {missing ? (
        <p
          data-src-missing=""
          className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-danger-text [overflow-wrap:anywhere]"
        >
          {missing}
        </p>
      ) : null}
    </div>
  );
}
