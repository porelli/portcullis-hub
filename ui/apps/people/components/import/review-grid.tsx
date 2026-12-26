'use client';

/**
 * <ReviewGrid> (md and up; web/directory.js renderImport's table): one
 * row per shown review row, at most 500. A tick (data-on="imp-tick",
 * data-key "<i>" or "m:<user>"), the username, the Status words, one
 * input per column (data-on="imp-cell"); a changed cell shows the current
 * value struck through and ↺ (data-act="imp-keep"); an issue marks its
 * own cell (by issue.field) and is written in the problem row under it.
 */
import * as React from 'react';
import { Mono, cn } from '@portcullis/ui';
import type { ImportReviewRow } from '@portcullis/api';
import type { ListField, ListUser } from '../../lib/list';
import { colIndex, issuesOf, rowTicked, rowUser, shownRows, type ImportState } from '../../lib/import';
import { ImportCell, IssueLine, headWord, issuesOn, rowStatusWords, type Dispatch } from './import-cells';

export const ROW_LIMIT = 500;

export type ReviewGridProps = {
  s: ImportState;
  dispatch: Dispatch;
  users: ListUser[];
  fields: ListField[];
};

export function ReviewGrid({ s, dispatch, users, fields }: ReviewGridProps) {
  const fs = React.useMemo(() => new Map(fields.map((f) => [f.name, f])), [fields]);
  const cols = s.header.map((c, j) => ({ c, j })).filter((x) => x.c !== 'username');
  const rows = shownRows(s);
  const span = cols.length + 3;
  return (
    <div className="pd-scroll min-w-0 overflow-x-auto rounded border border-border">
      <table className="pd-imp w-full text-sm">
        <thead className="bg-surface-2 text-left">
          <tr>
            <th scope="col" className="p-2">
              <span className="sr-only">Apply</span>
            </th>
            <th scope="col" className="p-2">
              username
            </th>
            <th scope="col" className="p-2">
              Status
            </th>
            {cols.map(({ c }) => (
              <th scope="col" key={c} className="p-2">
                {headWord(c, fs)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, ROW_LIMIT).map(({ i, rr }) => (
            <GridRow
              key={rr.status === 'missing' ? `m:${rr.user}` : String(i)}
              s={s}
              i={i}
              rr={rr}
              cols={cols}
              users={users}
              fields={fields}
              fs={fs}
              dispatch={dispatch}
            />
          ))}
          {rows.length > ROW_LIMIT ? (
            <tr>
              <td colSpan={span} className="p-2 text-text-muted">
                {rows.length - ROW_LIMIT} more rows: narrow the filter to see them.
              </td>
            </tr>
          ) : null}
          {!rows.length ? (
            <tr>
              <td colSpan={span} className="p-2 text-text-muted">
                No rows match the filters.
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}

/** The tick of a review row ("Apply <u>" / "Remove <u>"); none for an unchanged row. */
export function RowTick({
  s,
  i,
  rr,
  dispatch,
  label,
}: {
  s: ImportState;
  i: number;
  rr: ImportReviewRow;
  dispatch: Dispatch;
  label?: string;
}) {
  if (rr.status === 'same') return null;
  const missing = rr.status === 'missing';
  const key = missing ? `m:${rr.user}` : String(i);
  const user = missing ? rr.user : rowUser(s, i) || rr.user;
  const aria = `${missing ? 'Remove' : 'Apply'} ${user}`;
  const box = (
    <input
      type="checkbox"
      data-on="imp-tick"
      data-key={key}
      aria-label={label ? undefined : aria}
      checked={rowTicked(s, i, rr)}
      onChange={(e) => dispatch({ type: 'tick', key, on: e.target.checked })}
      className="h-5 w-5 shrink-0"
    />
  );
  return (
    <label
      className="inline-flex items-center gap-2"
      style={{ minHeight: 'var(--pc-touch)', minWidth: 'var(--pc-touch)' }}
    >
      {box}
      {label ? <span>{label}</span> : null}
    </label>
  );
}

function GridRow({
  s,
  i,
  rr,
  cols,
  users,
  fields,
  fs,
  dispatch,
}: {
  s: ImportState;
  i: number;
  rr: ImportReviewRow;
  cols: { c: string; j: number }[];
  users: ListUser[];
  fields: ListField[];
  fs: Map<string, ListField>;
  dispatch: Dispatch;
}) {
  const ticked = rowTicked(s, i, rr);
  const issues = issuesOf(rr);
  const pid = (k: number) => `pd-imp-p-${i}-${k}`;
  // A cell is described by its own field's issue lines.
  const describe = (col: string) =>
    issues
      .map((is, k) => (is.field === col ? pid(k) : ''))
      .filter(Boolean)
      .join(' ');
  const trClass = cn(
    'border-t border-border align-top',
    `pd-imp-${rr.status}`,
    issues.length && ticked && 'pd-imp-bad',
    !ticked && 'pd-imp-off text-text-muted'
  );
  if (rr.status === 'missing') {
    const u = users.find((x) => x.username === rr.user);
    return (
      <tr className={trClass}>
        <td className="p-2">
          <RowTick s={s} i={i} rr={rr} dispatch={dispatch} />
        </td>
        <td className="p-2">
          <Mono>{rr.user}</Mono>
        </td>
        <td className="p-2">{ticked ? <b>{rowStatusWords(rr, true)}</b> : rowStatusWords(rr, false)}</td>
        <td colSpan={cols.length} className="p-2 text-text-muted">
          tick to remove this person{u?.display_name ? ` (${u.display_name})` : ''}
        </td>
      </tr>
    );
  }
  const ucol = colIndex(s, 'username');
  const user = rowUser(s, i) || rr.user;
  return (
    <>
      <tr className={trClass}>
        <td className="p-2">
          <RowTick s={s} i={i} rr={rr} dispatch={dispatch} />
        </td>
        <td className="p-2">
          {ucol >= 0 ? (
            <ImportCell
              s={s}
              i={i}
              j={ucol}
              user={user}
              users={users}
              fields={fs}
              dispatch={dispatch}
              describedBy={describe('username')}
            />
          ) : (
            <Mono>{rr.user}</Mono>
          )}
        </td>
        <td className="p-2 whitespace-nowrap">{rowStatusWords(rr, ticked)}</td>
        {cols.map(({ c, j }) => (
          <td key={c} className={cn('p-2', issuesOn(issues, c).length && 'pd-imp-problem')}>
            <ImportCell
              s={s}
              i={i}
              j={j}
              user={user}
              users={users}
              fields={fs}
              dispatch={dispatch}
              describedBy={describe(c)}
            />
          </td>
        ))}
      </tr>
      {issues.length ? (
        <tr className="pd-imp-probrow">
          <td />
          <td colSpan={cols.length + 2} className="px-2 pb-2">
            {issues.map((is, k) => (
              <IssueLine key={k} id={pid(k)} is={is} fields={fields} rr={rr} />
            ))}
          </td>
        </tr>
      ) : null}
    </>
  );
}
