'use client';

/**
 * <ImportReview> (web/directory.js importUpload, reReview, renderImport;
 * mockups invite-import.html "Import CSV"): the review of an uploaded CSV
 * in place of the list (/?import=1). Nothing changes until Apply.
 *
 * - The head: People › Import, "Import review: <file>", the counts, the
 *   intro, the ignored columns and a re-check's error (role="alert").
 * - Show rows (data-on="imp-show") and the filter (#pd-imp-q).
 * - <ReviewGrid> (md and up) or <ReviewCards>; + add row (write) and
 *   Download CSV (formula cells neutralised, csvBlob); the effect on
 *   rule-based groups (aria-live); <ImportFooter>; after Apply,
 *   <ImportResults>.
 * - Each edit re-checks 400 ms after the last one: POST
 *   /api/directory/import/review {header, rows} (JSON); a stale answer is
 *   ignored by the reducer (seq and the rows it read).
 * - Leaving with the review open asks first (the leave guard, mounted here).
 *
 * uploadCSV is Import CSV's upload: over 5 MB nothing is sent; otherwise
 * the one multipart write (file).
 */
import * as React from 'react';
import { ApiError, api, unwrap, type ImportReviewAnswer } from '@portcullis/api';
import { Button, Input, LeaveGuardProvider, Mono, useLeaveGuard, useMediaQuery } from '@portcullis/ui';
import { Download, Plus, TriangleAlert } from 'lucide-react';
import type { ListField, ListUser } from '../../lib/list';
import {
  STATUSES,
  csvBlob,
  effectOf,
  initImport,
  reduce,
  reviewedName,
  stats,
  statusWords,
  type ImportState,
  type RowStatus,
} from '../../lib/import';
import { Datalists, type Dispatch } from './import-cells';
import { ReviewGrid } from './review-grid';
import { ReviewCards } from './review-cards';
import { ImportFooter } from './import-footer';
import { ImportResults } from './import-results';

export const MAX_CSV = 5 * 1024 * 1024;

export type Upload = { file: string; answer: ImportReviewAnswer };

/** Import CSV's upload: the review answer, or the refusal's words. */
export async function uploadCSV(file: File): Promise<Upload | { error: string }> {
  if (file.size > MAX_CSV) return { error: 'CSV file too large (max 5 MB)' };
  const fd = new FormData();
  fd.append('file', file, file.name);
  try {
    // The one multipart body: the browser sets its Content-Type (with the boundary).
    const answer = await unwrap<ImportReviewAnswer>(
      await api.POST('/api/directory/import/review', {
        body: fd as never,
        bodySerializer: (b: unknown) => b as FormData,
      })
    );
    return { file: file.name, answer };
  } catch (err) {
    return { error: `Import: ${err instanceof Error ? err.message : String(err)}` };
  }
}

const SHOW_WORDS: Record<RowStatus, string> = {
  new: 'new',
  changed: 'changed',
  missing: 'not in file',
  same: 'unchanged',
};

export type ImportReviewProps = {
  upload: Upload;
  users: ListUser[];
  fields: ListField[];
  /** The review ends (discarded, or Done after Apply): back to the list. */
  onClose: () => void;
};

export function ImportReview(props: ImportReviewProps) {
  return (
    <LeaveGuardProvider>
      <Review {...props} />
    </LeaveGuardProvider>
  );
}

/**
 * The 400 ms re-check after the last edit: every edit bumps seq (and
 * replaces rows), so the timer restarts and sends the rows of the last one.
 */
function useReReview(s: ImportState, dispatch: Dispatch) {
  const { seq, pending, header, rows } = s;
  React.useEffect(() => {
    if (!pending || seq === 0) return;
    const t = setTimeout(() => {
      const sentRows = rows.map((r) => [...r]);
      dispatch({ type: 'reviewSent' });
      void (async () => {
        try {
          const ans = await unwrap<ImportReviewAnswer>(
            await api.POST('/api/directory/import/review', { body: { header, rows: sentRows } })
          );
          dispatch({ type: 'reviewAnswer', seq, sentRows, review: ans.review });
        } catch (err) {
          const error = err instanceof ApiError || err instanceof Error ? err.message : String(err);
          dispatch({ type: 'reviewAnswer', seq, sentRows, error });
        }
      })();
    }, 400);
    return () => clearTimeout(t);
  }, [seq, pending, header, rows, dispatch]);
}

function Review({ upload, users, fields, onClose }: ImportReviewProps) {
  const wide = useMediaQuery('(min-width: 768px)');
  const [s, dispatch] = React.useReducer(reduce, upload, (u) => initImport(u.file, u.answer));
  useLeaveGuard('import', !s.results, 'the import review');
  useReReview(s, dispatch);

  if (s.results) return <ImportResults file={s.file} results={s.results} onDone={onClose} />;

  const st = stats(s, fields);
  const unknown = s.review.unknown_columns || [];
  const effect = effectOf(s.review);

  const download = () => {
    const url = URL.createObjectURL(csvBlob(s));
    const a = document.createElement('a');
    a.href = url;
    a.download = reviewedName(s.file);
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(url);
      a.remove();
    }, 0);
  };

  return (
    <section className="pd-import min-w-0" aria-labelledby="pd-imp-h">
      <nav aria-label="Breadcrumb" className="mb-1 text-sm text-text-muted">
        People › Import
      </nav>
      <h1 id="pd-imp-h" className="text-xl font-semibold break-words">
        Import review: <Mono>{s.file}</Mono>
      </h1>
      <p className="text-sm">{statusWords(st, s.show)}</p>
      <p className="mt-2 text-sm text-text-muted">
        Uploading changed nothing yet. Edit any cell; ↺ keeps what Portcullis has. Several values: separate them with |.
        An empty cell clears a field, but email and display name can’t be cleared by import. A leading &apos; before =,
        +, -, @ is dropped on upload.
      </p>
      {unknown.length ? (
        <p role="note" className="mt-2 flex items-start gap-2 rounded border border-warn/60 px-3 py-2 text-sm">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Ignored columns (not a field):{' '}
            {unknown.map((c, k) => (
              <React.Fragment key={c}>
                {k ? ', ' : ''}
                <code>{c}</code>
              </React.Fragment>
            ))}
          </span>
        </p>
      ) : null}
      {s.error ? (
        <p role="alert" className="mt-2 rounded border border-danger/60 px-3 py-2 text-sm text-danger-text">
          {s.error}
        </p>
      ) : null}
      <div role="group" aria-label="Show rows" className="my-3 flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-sm">Show:</span>
        {STATUSES.map((k) => (
          <label key={k} className="inline-flex items-center gap-2 text-sm" style={{ minHeight: 'var(--pc-touch)' }}>
            <input
              type="checkbox"
              data-on="imp-show"
              value={k}
              checked={s.show[k]}
              onChange={(e) => dispatch({ type: 'show', status: k, on: e.target.checked })}
              className="h-5 w-5"
            />
            {SHOW_WORDS[k]}
          </label>
        ))}
        <label className="sr-only" htmlFor="pd-imp-q">
          Filter rows
        </label>
        <Input
          id="pd-imp-q"
          data-on="imp-q"
          type="search"
          placeholder="filter…"
          className="w-full sm:w-[200px]"
          value={s.q}
          onChange={(e) => dispatch({ type: 'q', q: e.target.value })}
        />
      </div>
      {wide ? (
        <ReviewGrid s={s} dispatch={dispatch} users={users} fields={fields} />
      ) : (
        <ReviewCards s={s} dispatch={dispatch} users={users} fields={fields} />
      )}
      <Datalists fields={fields} users={users} />
      <div className="mt-3 flex flex-wrap gap-2">
        <Button write type="button" variant="outline" data-act="imp-add" onClick={() => dispatch({ type: 'addRow' })}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          add row
        </Button>
        <Button type="button" variant="outline" data-act="imp-download" onClick={download}>
          <Download className="h-4 w-4" aria-hidden="true" />
          Download CSV
        </Button>
      </div>
      <p className="pd-effect mt-3 text-sm" aria-live="polite">
        <b>Effect on rule-based groups:</b>{' '}
        {s.pending ? (
          <span className="text-text-muted">recomputing…</span>
        ) : effect.length ? (
          effect.map((e, k) => (
            <React.Fragment key={e.group}>
              {k ? ' · ' : ''}
              <Mono>{e.group}</Mono> +{e.add}
              <span className="sr-only"> added</span>
              {e.remove ? (
                <>
                  {' '}
                  −{e.remove}
                  <span className="sr-only"> removed</span>
                </>
              ) : null}
            </React.Fragment>
          ))
        ) : (
          <span className="text-text-muted">no change</span>
        )}
      </p>
      <ImportFooter s={s} dispatch={dispatch} users={users} fields={fields} onDiscard={onClose} />
    </section>
  );
}
