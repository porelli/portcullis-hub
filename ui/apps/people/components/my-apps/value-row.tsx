'use client';

/**
 * One of the caller's resolved values (web/myapps.js card()'s value rows):
 * the label, the value in bold, "fail-closed" in words when the groups'
 * settings couldn't be combined, where it comes from and when a change
 * reaches the app. Server text is text.
 */
import * as React from 'react';
import type { MyAppValue } from '@portcullis/api';
import { APPLIES, reasonText, wordsOf } from '../../lib/my-apps/entry';
import { Tag } from './parts';

export function ValueRow({ v }: { v: MyAppValue }) {
  const why = reasonText(v.reason);
  const when = wordsOf(APPLIES, v.applies);
  return (
    <div className="ma-value py-2" data-ma-key={v.key}>
      <dt className="text-sm text-text-muted">{v.label || v.key}</dt>
      <dd className="min-w-0 break-words">
        <b>{v.value}</b>
        {v.reason && v.reason.source === 'fail-closed' ? (
          <>
            {' '}
            <Tag tone="warn">fail-closed</Tag>
          </>
        ) : null}
        {why ? <span className="text-sm text-text-muted"> · {why}</span> : null}
        {when ? <div className="text-sm text-text-muted">{when}</div> : null}
      </dd>
    </div>
  );
}
