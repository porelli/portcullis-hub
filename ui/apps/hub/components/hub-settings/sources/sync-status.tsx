'use client';

/**
 * <SyncStatus last> (#source-sync-status, was index.html loadSourceSync):
 * syncSummary's line with its state as a badge word (ok success,
 * incomplete warn, running… secondary: words, never colour alone), then
 * missingText as a red note when set. Hub time (useHubTime().short).
 * Everything is text: a source name or an app id is never markup.
 */
import type { ReactNode } from 'react';
import { Badge } from '@portcullis/ui';
import { missingText, syncSummary, type Last } from '../../../lib/hub-settings/sources/model';
import { useHubTime } from '../../../lib/time/hub-time';

/** The state word syncSummary writes, and its badge. */
const STATE_BADGE = {
  ok: { word: 'ok', variant: 'success' },
  incomplete: { word: 'incomplete', variant: 'warn' },
  running: { word: 'running…', variant: 'secondary' },
} as const;

export function SyncStatus({ last }: { last: Last }) {
  const { short } = useHubTime();
  const s = syncSummary(last, short);
  const missing = missingText(last);
  let summary: ReactNode = s.text;
  if (s.state !== 'none') {
    const { word, variant } = STATE_BADGE[s.state];
    const mark = `: ${word} · `;
    const at = s.text.indexOf(mark);
    if (at >= 0) {
      summary = (
        <>
          {s.text.slice(0, at + 2)}
          <Badge variant={variant} data-src-state={s.state} className="align-middle">
            {word}
          </Badge>
          {s.text.slice(at + 2 + word.length)}
        </>
      );
    }
  }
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
