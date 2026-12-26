'use client';

/**
 * <ImportResults> (web/directory.js importResultsHtml): each applied
 * row's result and, for a new person, the setup link once: a read-only
 * #pd-inv-<i> with Copy (data-act="copy-input", data-input) and its
 * expiry. Review Focus 5: Done (data-act="imp-done"), pagehide and
 * unmount drop the results (onDone ends the review); nothing is kept.
 */
import * as React from 'react';
import { flushSync } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Copy, TriangleAlert } from 'lucide-react';
import {
  Badge,
  Button,
  Input,
  Mono,
  formatHubDateTime,
  invalidateDirectory,
  toast,
  useMediaQuery,
  useSession,
} from '@portcullis/ui';
import type { ImportResult } from '../../lib/import';

export type ImportResultsProps = {
  file: string;
  results: ImportResult[];
  /** The results are dropped: back to the list. */
  onDone: () => void;
};

export function ImportResults({ file, results, onDone }: ImportResultsProps) {
  const wide = useMediaQuery('(min-width: 768px)');
  const qc = useQueryClient();
  const { time_zone: tz } = useSession();

  // Leaving the page drops the links at once (before a back-forward cache keeps the page).
  React.useEffect(() => {
    const drop = () => flushSync(() => onDone());
    window.addEventListener('pagehide', drop);
    return () => window.removeEventListener('pagehide', drop);
  }, [onDone]);

  const copy = async (id: string) => {
    const el = document.getElementById(id) as HTMLInputElement | null;
    if (!el) return;
    try {
      await navigator.clipboard.writeText(el.value);
      toast.success('Copied.');
    } catch {
      el.focus();
      el.select();
    }
  };

  const result = (r: ImportResult) => (
    <>
      {r.ok ? <Badge variant="success">done</Badge> : <Badge variant="danger">failed</Badge>}
      {r.error ? <div className="mt-1 text-sm text-text-muted">{r.error}</div> : null}
    </>
  );
  const link = (r: ImportResult, i: number) =>
    r.invite ? (
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex min-w-0 items-center gap-2">
          <label className="sr-only" htmlFor={`pd-inv-${i}`}>
            Invite link for {r.user}
          </label>
          <Input id={`pd-inv-${i}`} readOnly className="min-w-0 flex-1 font-mono" value={r.invite.url} />
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-act="copy-input"
            data-input={`pd-inv-${i}`}
            onClick={() => void copy(`pd-inv-${i}`)}
          >
            <Copy className="h-4 w-4" aria-hidden="true" />
            Copy
          </Button>
        </div>
        <div className="text-xs text-text-muted">expires {formatHubDateTime(r.invite.expires_at, tz)}</div>
      </div>
    ) : null;

  return (
    <section aria-labelledby="pd-imp-done-h">
      <nav aria-label="Breadcrumb" className="mb-1 text-sm text-text-muted">
        People › Import
      </nav>
      <h1 id="pd-imp-done-h" className="text-xl font-semibold">
        Import applied: <Mono>{file}</Mono>
      </h1>
      <p className="text-sm text-text-muted">Rows were applied one at a time</p>
      <p role="note" className="my-3 flex items-start gap-2 rounded border border-warn/60 px-3 py-2 text-sm">
        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>Copy the setup links now: they won’t be shown again.</span>
      </p>
      {wide ? (
        <div className="overflow-x-auto rounded border border-border">
          <table className="w-full text-sm">
            <thead className="bg-surface-2 text-left">
              <tr>
                <th scope="col" className="p-2">
                  Person
                </th>
                <th scope="col" className="p-2">
                  Result
                </th>
                <th scope="col" className="p-2">
                  Setup link
                </th>
              </tr>
            </thead>
            <tbody>
              {results.map((r, i) => (
                <tr key={i} className="border-t border-border align-top">
                  <td className="p-2">
                    <Mono>{r.user}</Mono>
                  </td>
                  <td className="p-2">{result(r)}</td>
                  <td className="p-2">{link(r, i)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {results.map((r, i) => (
            <div key={i} className="rounded border border-border bg-surface p-3">
              <div className="flex flex-wrap items-center gap-2">
                <Mono className="break-all">{r.user}</Mono>
              </div>
              <div className="mt-1">{result(r)}</div>
              <div className="mt-2">{link(r, i)}</div>
            </div>
          ))}
        </div>
      )}
      <div className="mt-3">
        <Button
          type="button"
          data-act="imp-done"
          onClick={() => {
            void invalidateDirectory(qc);
            onDone();
          }}
        >
          Done
        </Button>
      </div>
    </section>
  );
}
