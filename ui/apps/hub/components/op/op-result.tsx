'use client';

/**
 * <OpResult record>: what an ended operation left (contract §11.7): an ok
 * record's result keys under the old panel's OPP_RESULT labels (an unknown
 * key by its name, an empty value left out), then the warnings of an ok
 * or stopped record.
 */
import * as React from 'react';
import type { OpRecord } from '@portcullis/api';
import { Mono } from '@portcullis/ui';
import { opPhase } from './op-words';

/** The labels of an ok record's result keys (the old panel's OPP_RESULT). */
export const RESULT_LABELS: Record<string, string> = {
  archive: 'Archive',
  backup: 'Automatic backup',
  pre_restore_backup: 'Pre-restore backup',
  instance: 'Instance',
  groups_created: 'Groups created',
};

export function OpResult({ record }: { record: OpRecord }) {
  const phase = opPhase(record);
  const result = Object.entries(record.result ?? {})
    .filter(([, v]) => v)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const warnings = record.warnings ?? [];
  const showResult = phase === 'ok' && result.length > 0;
  const showWarnings = (phase === 'ok' || phase === 'stopped') && warnings.length > 0;
  if (!showResult && !showWarnings) return null;
  return (
    <>
      {showResult && (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm" aria-label="Result">
          {result.map(([k, v]) => (
            <React.Fragment key={k}>
              <dt className="text-text-muted">{RESULT_LABELS[k] ?? k}</dt>
              <dd className="min-w-0 break-all">
                <Mono>{v}</Mono>
              </dd>
            </React.Fragment>
          ))}
        </dl>
      )}
      {showWarnings && (
        <>
          <div className="border-t border-border pt-2 text-xs font-semibold uppercase tracking-wide text-text-muted">Warnings</div>
          <ul aria-label="Warnings" className="list-disc pl-5 text-sm">
            {warnings.map((w, i) => (
              <li key={i} className="[overflow-wrap:anywhere]">
                {w}
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
