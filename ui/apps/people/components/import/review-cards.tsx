'use client';

/**
 * <ReviewCards> (below md; mockups invite-import.html, phone): one card
 * per shown review row with the user, a status tag in words, a summary
 * ("City ~~Milan~~ → Lyon · …"), one ⚠ line per issue, and Edit row… (Fix…
 * when it has issues) opening <EditRowSheet>. A person not in the file
 * has the "Remove <u>" tick instead.
 */
import * as React from 'react';
import { Button, Mono, cn } from '@portcullis/ui';
import type { ImportReviewRow } from '@portcullis/api';
import type { ListField, ListUser } from '../../lib/list';
import { plural } from '../../lib/list';
import { cellView, issuesOf, rowUser, shownRows, type ImportState } from '../../lib/import';
import { IssueLine, headWord, type Dispatch } from './import-cells';
import { RowTick, ROW_LIMIT } from './review-grid';
import { EditRowSheet } from './edit-row-sheet';

export type ReviewCardsProps = {
  s: ImportState;
  dispatch: Dispatch;
  users: ListUser[];
  fields: ListField[];
};

const TAG = 'inline-flex items-center rounded-full border border-border px-2 py-0.5 text-xs font-medium';

function tagWords(rr: ImportReviewRow): string {
  const n = issuesOf(rr).length;
  if (n) return plural(n, 'problem');
  if (rr.status === 'missing') return 'not in file';
  if (rr.status === 'same') return 'unchanged';
  return rr.status;
}

export function ReviewCards({ s, dispatch, users, fields }: ReviewCardsProps) {
  const fs = React.useMemo(() => new Map(fields.map((f) => [f.name, f])), [fields]);
  const fieldNames = React.useMemo(() => new Set(fs.keys()), [fs]);
  const [editing, setEditing] = React.useState<number | null>(null);
  const rows = shownRows(s);
  return (
    <div className="pd-imp-cards flex flex-col gap-2">
      {rows.slice(0, ROW_LIMIT).map(({ i, rr }) => {
        const issues = issuesOf(rr);
        const missing = rr.status === 'missing';
        const user = missing ? rr.user : rowUser(s, i) || rr.user;
        const u = users.find((x) => x.username === rr.user);
        // The summary: what changes (changed), or the values (new).
        const parts: React.ReactNode[] = [];
        if (!missing) {
          s.header.forEach((col, j) => {
            if (col === 'username') return;
            const v = cellView(s, i, j, users, fieldNames);
            if (rr.status === 'new') {
              if (v.value.trim()) parts.push(v.value);
            } else if (v.current) {
              parts.push(
                <>
                  {headWord(col, fs)}{' '}
                  <s>
                    <span className="sr-only">current value: </span>
                    {v.current.join(' | ') || '(empty)'}
                  </s>{' '}
                  → {v.value || '(empty)'}
                </>
              );
            }
          });
        }
        return (
          <div
            key={missing ? `m:${rr.user}` : String(i)}
            className={cn('rounded border border-border bg-surface p-3', `pd-imp-${rr.status}`)}
          >
            <div className="flex flex-wrap items-center gap-2">
              <Mono className="break-all">{user}</Mono>
              <span className={cn(TAG, issues.length && 'border-danger text-danger-text')}>{tagWords(rr)}</span>
            </div>
            {parts.length ? (
              <p className="mt-1 text-sm break-words">
                {parts.map((p, k) => (
                  <React.Fragment key={k}>
                    {k ? ' · ' : ''}
                    {p}
                  </React.Fragment>
                ))}
              </p>
            ) : null}
            {rr.status === 'new' ? <p className="text-sm text-text-muted">gets a setup link</p> : null}
            {issues.map((is, k) => (
              <IssueLine key={k} is={is} fields={fields} rr={rr} />
            ))}
            {missing ? (
              <>
                <p className="mt-1 text-sm text-text-muted">
                  tick to remove this person{u?.display_name ? ` (${u.display_name})` : ''}
                </p>
                <RowTick s={s} i={i} rr={rr} dispatch={dispatch} label={`Remove ${rr.user}`} />
              </>
            ) : (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <RowTick s={s} i={i} rr={rr} dispatch={dispatch} label="Apply" />
                <Button type="button" variant="outline" size="sm" data-act="imp-edit-row" onClick={() => setEditing(i)}>
                  {issues.length ? 'Fix…' : 'Edit row…'}
                </Button>
              </div>
            )}
          </div>
        );
      })}
      {rows.length > ROW_LIMIT ? (
        <p className="text-sm text-text-muted">{rows.length - ROW_LIMIT} more rows: narrow the filter to see them.</p>
      ) : null}
      {!rows.length ? <p className="text-sm text-text-muted">No rows match the filters.</p> : null}
      {editing !== null ? (
        <EditRowSheet
          s={s}
          i={editing}
          dispatch={dispatch}
          users={users}
          fields={fields}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  );
}
