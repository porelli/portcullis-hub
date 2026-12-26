'use client';

/**
 * The import review's shared pieces (web/directory.js renderImport and
 * cellInput): one cell's input with the current value struck through, ↺
 * keep current and the edited note; the issue lines; the column words;
 * the datalists of the list and person fields. The grid, the phone cards
 * and the edit-row sheet draw rows with these.
 */
import * as React from 'react';
import { Button, Input, Label, cn } from '@portcullis/ui';
import type { ImportIssue, ImportReviewRow } from '@portcullis/api';
import type { ListField, ListUser } from '../../lib/list';
import { cellView, issueWords, type ImportAction, type ImportState } from '../../lib/import';

export type Dispatch = React.Dispatch<ImportAction>;

/** A column's heading: "name" for display_name, a field's label, else the column as written. */
export function headWord(col: string, fields: Map<string, ListField>): string {
  if (col === 'display_name') return 'name';
  return fields.get(col)?.label || col;
}

/** A row's Status words in the grid. */
export function rowStatusWords(rr: ImportReviewRow, ticked: boolean): string {
  switch (rr.status) {
    case 'new':
      return 'new · gets a setup link';
    case 'missing':
      return 'not in file' + (ticked ? ' · will be removed' : '');
    case 'same':
      return 'unchanged';
    default:
      return rr.status;
  }
}

/** The issues of a row on column col (by issue.field). */
export function issuesOn(issues: ImportIssue[], col: string): ImportIssue[] {
  return issues.filter((is) => is.field === col);
}

/** One issue line: ⚠ (hidden), "Problem:" for a screen reader, the words. */
export function IssueLine({
  is,
  fields,
  rr,
  id,
}: {
  is: ImportIssue;
  fields: ListField[];
  rr: ImportReviewRow;
  id?: string;
}) {
  return (
    <div id={id} className="flex items-start gap-1 text-sm text-danger-text">
      <span aria-hidden="true">⚠</span>
      <span>
        <span className="sr-only">Problem:</span> {issueWords(is, fields, rr)}
      </span>
    </div>
  );
}

export type ImportCellProps = {
  s: ImportState;
  i: number;
  j: number;
  user: string;
  users: ListUser[];
  fields: Map<string, ListField>;
  dispatch: Dispatch;
  /** The issue words' element ids this cell is described by ('' when none). */
  describedBy: string;
  /** A visible label (the edit-row sheet), else the input's aria-label "Row <n> <col>". */
  label?: string;
  id?: string;
};

/** Column j of file row i: the struck current value, the input, ↺ and the edited note. */
export function ImportCell({ s, i, j, user, users, fields, dispatch, describedBy, label, id }: ImportCellProps) {
  const col = s.header[j] ?? '';
  const f = fields.get(col);
  const v = cellView(s, i, j, users, new Set(fields.keys()));
  const bad = !!describedBy;
  const list = f && (f.kind === 'list' || f.kind === 'person') ? `pd-dl-${f.name}` : undefined;
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      {label ? <Label htmlFor={id}>{label}</Label> : null}
      {v.current ? (
        <s className="text-xs text-text-muted">
          <span className="sr-only">current value: </span>
          {v.current.join(' | ') || '(empty)'}
        </s>
      ) : null}
      <div className="flex items-center gap-1">
        <Input
          id={id}
          type="text"
          className={cn('pd-cell min-w-[7rem]', bad && 'border-danger')}
          data-on="imp-cell"
          data-r={String(i)}
          data-c={String(j)}
          aria-label={label ? undefined : `Row ${i + 1} ${col}`}
          aria-invalid={bad ? true : undefined}
          aria-describedby={describedBy || undefined}
          autoComplete="off"
          list={list}
          value={v.value}
          onChange={(e) => dispatch({ type: 'cell', r: i, c: j, value: e.target.value })}
        />
        {v.current ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-act="imp-keep"
            aria-label={`Keep the current ${col} of ${user}`}
            onClick={() => dispatch({ type: 'keep', r: i, c: j, users })}
          >
            <span aria-hidden="true">↺</span>
          </Button>
        ) : null}
      </div>
      {v.note ? <div className="text-xs text-text-muted">{v.note}</div> : null}
    </div>
  );
}

/** One <datalist id="pd-dl-<field>"> per list field (its values) and person field (the directory's people). */
export function Datalists({ fields, users }: { fields: ListField[]; users: ListUser[] }) {
  return (
    <>
      {fields
        .filter((f) => f.kind === 'list' || f.kind === 'person')
        .map((f) => (
          <datalist key={f.name} id={`pd-dl-${f.name}`}>
            {(f.kind === 'list' ? f.values || [] : users.map((u) => u.username)).map((v) => (
              <option key={v} value={v} />
            ))}
          </datalist>
        ))}
    </>
  );
}
