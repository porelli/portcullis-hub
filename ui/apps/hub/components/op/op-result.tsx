'use client';

/**
 * <OpResult record>: what an ended operation left (contract §11.7): an ok
 * record's result keys under the old panel's OPP_RESULT labels (an unknown
 * key by its name, an empty value left out), then the warnings of an ok
 * or stopped record — the coded ones (warning_details) when it has them:
 * a path_shared or folder_ref_dropped warning naming a setting links
 * "Setting <key>" to the instance's Settings tab at that option.
 */
import * as React from 'react';
import Link from 'next/link';
import type { OpRecord, OpWarning } from '@portcullis/api';
import { Mono } from '@portcullis/ui';
import { instanceHref } from '../../lib/updates/format';
import { opPhase } from './op-words';

/** The labels of an ok record's result keys (the old panel's OPP_RESULT). */
export const RESULT_LABELS: Record<string, string> = {
  archive: 'Archive',
  backup: 'Automatic backup',
  pre_restore_backup: 'Pre-restore backup',
  instance: 'Instance',
  groups_created: 'Groups created',
};

/** The warning codes whose setting is worth opening. */
const SETTING_CODES: ReadonlySet<OpWarning['code']> = new Set(['path_shared', 'folder_ref_dropped']);

function Warning({ w, instance, onLeave }: { w: OpWarning; instance?: string; onLeave?: () => void }) {
  const setting = instance && w.setting && SETTING_CODES.has(w.code) ? w.setting : '';
  return (
    <>
      {w.text}
      {setting && (
        <>
          {' '}
          <Link
            href={`${instanceHref(instance!, 'settings')}&opt=${encodeURIComponent(setting)}`}
            className="text-accent underline underline-offset-2"
            onClick={onLeave}
          >
            Setting <Mono>{setting}</Mono>
          </Link>
        </>
      )}
    </>
  );
}

export interface OpResultProps {
  record: OpRecord;
  /** The sheet's instance; a restore as new's own (result.instance) wins for the warnings' links. */
  instance?: string;
  /** A warning's link closes what shows the result first. */
  onLeave?: () => void;
}

export function OpResult({ record, instance, onLeave }: OpResultProps) {
  const phase = opPhase(record);
  const result = Object.entries(record.result ?? {})
    .filter(([, v]) => v)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  // The coded warnings, when the record has them (same length and order as warnings).
  const warnings: OpWarning[] = record.warning_details?.length
    ? record.warning_details
    : (record.warnings ?? []).map((text) => ({ text, code: 'other' }));
  const target = record.result?.instance || instance;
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
                <Warning w={w} instance={target} onLeave={onLeave} />
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
