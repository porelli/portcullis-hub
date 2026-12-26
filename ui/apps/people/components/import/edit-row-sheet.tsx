'use client';

/**
 * <EditRowSheet> (phones): one review row's cells in a full-screen sheet,
 * one labelled input per column, the current value struck through with ↺,
 * and each issue written under its own field (issue.field); a row-level
 * issue at the top. Edits are dispatched as they are typed; Done closes.
 */
import * as React from 'react';
import {
  Button,
  PD_DIALOG_CLOSE,
  PD_DIALOG_TITLE_ID,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@portcullis/ui';
import type { ListField, ListUser } from '../../lib/list';
import { issuesOf, rowUser, type ImportState } from '../../lib/import';
import { ImportCell, IssueLine, headWord, type Dispatch } from './import-cells';
import { RowTick } from './review-grid';

export type EditRowSheetProps = {
  s: ImportState;
  i: number;
  dispatch: Dispatch;
  users: ListUser[];
  fields: ListField[];
  onClose: () => void;
};

export function EditRowSheet({ s, i, dispatch, users, fields, onClose }: EditRowSheetProps) {
  const fs = React.useMemo(() => new Map(fields.map((f) => [f.name, f])), [fields]);
  const rr = s.review.rows[i];
  if (!rr) return null;
  const issues = issuesOf(rr);
  const user = rowUser(s, i) || rr.user;
  const known = new Set(s.header);
  const rowLevel = issues.map((is, k) => ({ is, k })).filter(({ is }) => !is.field || !known.has(is.field));
  const pid = (k: number) => `pd-er-p-${k}`;
  return (
    <Sheet
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
    >
      <SheetContent
        side="bottom"
        closeProps={PD_DIALOG_CLOSE}
        aria-labelledby={PD_DIALOG_TITLE_ID}
        className="flex h-dvh max-h-dvh flex-col gap-4 overflow-y-auto"
      >
        <SheetHeader className="pr-10 text-left">
          <SheetTitle id={PD_DIALOG_TITLE_ID}>Edit row {i + 1}</SheetTitle>
          <SheetDescription>{user}</SheetDescription>
        </SheetHeader>
        {rowLevel.map(({ is, k }) => (
          <IssueLine key={k} id={pid(k)} is={is} fields={fields} rr={rr} />
        ))}
        <RowTick s={s} i={i} rr={rr} dispatch={dispatch} label={`Apply this row`} />
        {s.header.map((col, j) => {
          const mine = issues.map((is, k) => ({ is, k })).filter(({ is }) => is.field === col);
          return (
            <div key={col} className="flex flex-col gap-1">
              <ImportCell
                s={s}
                i={i}
                j={j}
                id={`pd-er-${j}`}
                label={headWord(col, fs)}
                user={user}
                users={users}
                fields={fs}
                dispatch={dispatch}
                describedBy={mine.map(({ k }) => pid(k)).join(' ')}
              />
              {mine.map(({ is, k }) => (
                <IssueLine key={k} id={pid(k)} is={is} fields={fields} rr={rr} />
              ))}
            </div>
          );
        })}
        <div className="flex justify-end">
          <Button type="button" onClick={onClose}>
            Done
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
