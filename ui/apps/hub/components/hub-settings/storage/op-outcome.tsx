'use client';

/**
 * <OpOutcome record>: a folder op's end (the old opResultHtml; the Storage
 * mockup's done and failed frames), data-fd-result="ok" | "failed".
 *
 * - ok: opResult's line as a success note (role="status"), its snapshot
 *   as <Mono>.
 * - failed: a danger note (role="alert"): "<op> failed: <error>", then
 *   "Rolled back." when rolled_back; "Permissions snapshot <s> was saved
 *   before anything changed." when the op named one; the hint; the output
 *   folded under "Output" (a <pre>, text). A failure never reads as a
 *   success.
 * - then the record's warnings.
 */
import * as React from 'react';
import { CheckCircle2, XCircle } from 'lucide-react';
import type { OpRecord } from '@portcullis/api';
import { cn } from '@portcullis/ui';
import { opResult, opWord } from '../../../lib/hub-settings/storage/model';
import { TextNodes, Warnings } from './text-nodes';

const WRAP = '[overflow-wrap:anywhere]';

const stop = (s: string) => (/[.!?]$/.test(s) ? s : s + '.');

function Output({ text }: { text: string }) {
  return (
    <details className="text-sm">
      <summary className="flex cursor-pointer select-none items-center" style={{ minHeight: 'var(--pc-touch)' }}>
        Output
      </summary>
      <pre
        // Focusable: the keyboard can scroll it (axe scrollable-region-focusable).
        tabIndex={0}
        aria-label="Output"
        className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap rounded bg-surface-2 p-2 font-mono text-xs [overflow-wrap:anywhere] focus:outline-none focus-visible:ring-2 focus-visible:ring-focus"
      >
        {text}
      </pre>
    </details>
  );
}

export function OpOutcome({ record }: { record: OpRecord }) {
  const r = opResult(record);
  if (r.ok) {
    return (
      <div data-fd-result="ok" className="flex flex-col gap-2">
        <div role="status" className={cn('flex items-start gap-2 rounded-lg border border-success/40 bg-success/10 px-3 py-2 text-sm', WRAP)}>
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
          <span className="min-w-0">
            <TextNodes nodes={r.text} />
          </span>
        </div>
        <Warnings items={r.warnings} />
      </div>
    );
  }
  const head = opWord(record.op) + ' failed';
  return (
    <div data-fd-result="failed" className="flex flex-col gap-2">
      <div role="alert" className={cn('flex items-start gap-2 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm', WRAP)}>
        <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger-text" aria-hidden="true" />
        <div className="min-w-0 space-y-1">
          <p>
            <b>{head}</b>
            {record.error ? ': ' + stop(record.error) : '.'}
            {r.rolledBack ? ' Rolled back.' : ''}
          </p>
          {r.snapshot ? (
            <p data-fd-snapshot="">
              <TextNodes nodes={r.text} />
            </p>
          ) : null}
          {r.hint ? <p className="text-text-muted">{r.hint}</p> : null}
        </div>
      </div>
      {r.output ? <Output text={r.output} /> : null}
      <Warnings items={r.warnings} />
    </div>
  );
}
