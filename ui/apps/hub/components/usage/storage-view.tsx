'use client';

/**
 * Plan 5 Task 13: <StorageView>, the Usage page's Storage view (the old
 * web/usage.js storageViewHtml, diskCellsHtml, groupStorageHtml,
 * itemRowHtml, folderRowsHtml and measure; usage.html's Storage frames;
 * contract §11.11).
 *
 * - The bar: *Measure now* (data-usage-measure="", off while a
 *   measurement runs), "last full run <ago>", and while one runs
 *   "measuring… <done> of <total>" with *Show progress* (the _usage sheet).
 * - Disks: a bar per filesystem, amber from 90 % and red from 97 % used,
 *   "546 GiB / 915 GiB · 59 % used, 369 GiB free" and what is on it.
 * - Apps: one group per app with its total and *Measure*
 *   (data-usage-measure="<id>"), then 3e's storageRows.
 * - Shared folders (Folder, Size, Used by) and Core.
 * - Below md the rows stack (target and size, then the words), as drawn.
 *
 * Measure POSTs /api/usage/storage/measure with {instance?}, opens the
 * sheet on _usage and toasts "Measuring storage"; a refusal shows inline
 * under the button that asked. Every value is a text node; null is "not
 * measured", never 0; figures older than 48 h are dimmed and say their age.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { InstanceUsage, StorageView as StorageData } from '@portcullis/api';
import { Button, Mono, cn, toast, useMediaQuery } from '@portcullis/ui';
import { useNow } from '../../lib/time/hub-time';
import { ageText, isStale, storageRows, type StorageRow } from '../../lib/usage/instance';
import { fmtBytes, fmtPct, ge } from '../../lib/usage/format';
import { useMeasure } from '../../lib/usage/queries';
import { diskName, diskRoleWords } from '../../lib/usage/share';
import { useOpProgress } from '../op/op-progress-context';
import { MemBar, NotMeasured, SUB } from './cells';

/** Used % from which a disk's bar is amber, and red (the old DISK_WARN, DISK_BAD). */
export const DISK_WARN = 90;
export const DISK_BAD = 97;

type Disk = StorageData['disks'][number];
type Group = StorageData['apps'][number];
type Folder = StorageData['folders'][number];
type Item = StorageData['core'][number];

const isNum = (v: unknown): v is number => typeof v === 'number' && isFinite(v);

export function diskTone(pct: number): 'ok' | 'warn' | 'bad' {
  return pct >= DISK_BAD ? 'bad' : pct >= DISK_WARN ? 'warn' : 'ok';
}

/** The disk's used %: the server's, else from its figures. */
function usedPct(d: Disk): number {
  if (isNum(d.used_percent)) return d.used_percent;
  return d.total_bytes > 0 ? (100 * (d.total_bytes - d.free_bytes)) / d.total_bytes : 0;
}

/** 3e's storage rows for a list of items (an app's or core's). */
function rowsOf(items: Item[], now: Date): StorageRow[] {
  return storageRows({ storage: { items } } as unknown as InstanceUsage, now);
}

export interface StorageViewProps {
  storage: StorageData | undefined;
  /** The read failed (shown while there is no view yet). */
  error?: Error | null;
  /** The engine's runtime ("Podman data" for the primary's engine disk). */
  runtime?: string | null;
  now?: Date;
}

/** Which Measure asked: '' is Measure now, else the instance. */
type Refusal = { key: string; text: string } | null;

export function StorageView({ storage, error, runtime, now: nowProp }: StorageViewProps) {
  const tick = useNow(1000);
  const now = nowProp ?? new Date(tick);
  const wide = useMediaQuery('(min-width: 768px)');
  const progress = useOpProgress();
  const qc = useQueryClient();
  const measure = useMeasure();
  const [asking, setAsking] = React.useState<string | null>(null);
  const [refusal, setRefusal] = React.useState<Refusal>(null);
  const errId = React.useId();

  if (!storage) {
    if (error) {
      return (
        <section data-usage-storage="" aria-label="Storage">
          <p role="alert" className="text-sm text-danger-text">
            {"Storage can't be read: " + (error.message || 'failed')}
          </p>
        </section>
      );
    }
    return (
      <section data-usage-storage="" aria-label="Storage">
        <p role="status" className="text-sm text-text-muted">
          Loading…
        </p>
      </section>
    );
  }

  const run = storage.running_op;

  const go = (key: string) => {
    setRefusal(null);
    setAsking(key);
    measure.mutate(key ? { instance: key } : {}, {
      onSuccess: () => {
        // GET /api/usage/storage/op answers the running (else the last)
        // measurement and takes no op id: the sheet opens on the key only.
        progress.open('_usage');
        toast.success('Measuring storage');
        void qc.invalidateQueries({ queryKey: ['usage', 'storage'] });
      },
      onError: (e) => setRefusal({ key, text: 'Measure: ' + (e instanceof Error ? e.message : String(e)) }),
      onSettled: () => setAsking(null),
    });
  };

  /** The refusal under the button keyed `key`, and the id the button points at. */
  const refusalFor = (key: string) => {
    if (!refusal || refusal.key !== key) return { node: null, id: undefined };
    const id = errId + '-' + (key || 'all');
    return {
      id,
      node: (
        <p id={id} role="alert" className="w-full text-sm text-danger-text">
          {refusal.text}
        </p>
      ),
    };
  };

  const all = refusalFor('');

  return (
    <section data-usage-storage="" aria-label="Storage" className="min-w-0 space-y-6">
      <div data-usage-bar="" className="flex flex-wrap items-center gap-2">
        <Button
          write
          size="sm"
          data-usage-measure=""
          disabled={!!run || asking !== null}
          aria-describedby={all.id}
          onClick={() => go('')}
        >
          Measure now
        </Button>
        <span data-usage-lastrun="" className="text-sm text-text-muted">
          {'last full run ' + ageText(storage.measured_at, now)}
        </span>
        {run ? (
          <>
            <span data-usage-measuring="" className="rounded bg-surface-2 px-2 py-0.5 text-sm">
              {run.total > 0 ? 'measuring… ' + run.done + ' of ' + run.total : 'measuring…'}
            </span>
            <Button variant="ghost" size="sm" onClick={() => progress.open('_usage')}>
              Show progress
            </Button>
          </>
        ) : null}
        {all.node}
      </div>

      <Disks disks={storage.disks || []} runtime={runtime} />

      <div data-usage-section="apps" className="space-y-3">
        <h3 className="text-base font-semibold">Apps</h3>
        {!(storage.apps || []).length ? <p className={SUB}>No app storage measured yet: Measure now.</p> : null}
        {(storage.apps || []).map((g) => {
          const r = refusalFor(g.instance);
          return (
            <AppGroup
              key={g.instance}
              group={g}
              now={now}
              wide={wide}
              disabled={asking !== null}
              describedBy={r.id}
              refusal={r.node}
              onMeasure={() => go(g.instance)}
            />
          );
        })}
      </div>

      <div data-usage-section="folders" className="space-y-3">
        <h3 className="text-base font-semibold">Shared folders</h3>
        {!(storage.folders || []).length ? (
          <p className={SUB}>No shared folders.</p>
        ) : (
          <Folders folders={storage.folders} now={now} wide={wide} />
        )}
      </div>

      <div data-usage-section="core" className="space-y-3">
        <h3 className="text-base font-semibold">Core</h3>
        {!(storage.core || []).length ? (
          <p className={SUB}>Core volumes not measured yet.</p>
        ) : (
          <ItemRows rows={rowsOf(storage.core, now)} wide={wide} label="Core" />
        )}
      </div>
    </section>
  );
}

function Disks({ disks, runtime }: { disks: Disk[]; runtime?: string | null }) {
  return (
    <div data-usage-section="disks" className="space-y-3">
      <h3 className="text-base font-semibold">Disks</h3>
      {!disks.length ? (
        <p className={SUB}>No filesystem measured yet.</p>
      ) : (
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {disks.map((d) => {
            const pct = usedPct(d);
            const tone = diskTone(pct);
            const role = diskRoleWords(d, d.server, runtime);
            const where = d.server && d.server !== 'primary' ? ' on ' + d.server : '';
            return (
              <li key={d.server + ':' + d.dev} data-usage-disk={tone} className="min-w-0 rounded border border-border bg-surface p-3">
                <p data-usage-disk-title="" className="text-sm [overflow-wrap:anywhere]">
                  <span className="font-semibold">{d.path || diskName(d)}</span>
                  {role || where ? <span className={SUB}>{' ' + (role || 'Disk') + where}</span> : null}
                </p>
                <MemBar pct={Math.min(100, Math.max(0, pct))} tone={tone} />
                <p data-usage-disk-fig="" className="text-sm">
                  {fmtBytes(d.total_bytes - d.free_bytes).text + ' / ' + fmtBytes(d.total_bytes).text + ' · '}
                  <span className={cn(tone === 'bad' && 'text-danger-text', tone === 'warn' && 'text-warn-text')}>
                    {fmtPct(pct).text + ' used'}
                  </span>
                  {', ' + fmtBytes(d.free_bytes).text + ' free'}
                </p>
                <p data-usage-disk-owners="" className={cn(SUB, '[overflow-wrap:anywhere]')}>
                  {(d.owners || []).join(', ') || 'nothing measured on it'}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function AppGroup({
  group: g,
  now,
  wide,
  disabled,
  describedBy,
  refusal,
  onMeasure,
}: {
  group: Group;
  now: Date;
  wide: boolean;
  disabled: boolean;
  describedBy?: string;
  refusal: React.ReactNode;
  onMeasure: () => void;
}) {
  const total = isNum(g.total_alloc_bytes) ? ge(g.partial, fmtBytes(g.total_alloc_bytes)).text : null;
  const name = g.name || g.instance;
  return (
    <div data-usage-group={g.instance} className="min-w-0 rounded border border-border bg-surface">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <h4 className="min-w-0 text-sm font-semibold [overflow-wrap:anywhere]">
          {name}{' '}
          <span className="font-normal text-text-muted">
            {'total '}
            {total ?? <NotMeasured />}
          </span>
        </h4>
        <Button
          write
          variant="outline"
          size="sm"
          className="ml-auto"
          data-usage-measure={g.instance}
          disabled={disabled}
          aria-describedby={describedBy}
          aria-label={'Measure ' + name}
          onClick={onMeasure}
        >
          Measure
        </Button>
        {refusal}
      </div>
      <div className="px-3 py-2">
        {(g.items || []).length ? (
          <ItemRows rows={rowsOf(g.items, now)} wide={wide} label={name} />
        ) : (
          <p className={SUB}>Not measured yet.</p>
        )}
      </div>
    </div>
  );
}

/** A row's size: the figure, else its "not measured (why)" words. */
function sizeOf(r: StorageRow): { size: React.ReactNode; note: string } {
  if (r.size) return { size: r.size, note: r.note || '' };
  return { size: <span className="usage-nm">{r.note || 'not measured'}</span>, note: '' };
}

function ItemRows({ rows, wide, label }: { rows: StorageRow[]; wide: boolean; label: string }) {
  // The phone rows' size can be its "not measured (why) · shared…" words:
  // capped and wrapping, else a long one widens the page past 390 px.
  if (!wide) {
    return (
      <ul className="divide-y divide-border">
        {rows.map((r, i) => {
          const s = sizeOf(r);
          return (
            <li key={i} data-usage-item="" data-usage-dim={r.dim ? '' : undefined} className="py-2">
              <div data-usage-l1="" className="flex items-start gap-2">
                <span className="min-w-0 flex-1 break-all">{r.mono ? <Mono>{r.what}</Mono> : r.what}</span>{' '}
                <span className="max-w-[60%] shrink-0 text-right text-sm font-semibold [overflow-wrap:anywhere]">{s.size}</span>
              </div>
              <div data-usage-l2="" className={SUB}>
                {[r.kind, s.note].filter(Boolean).join(' · ')}
              </div>
            </li>
          );
        })}
      </ul>
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full table-fixed text-sm" aria-label={label + ' storage'}>
        <colgroup>
          <col className="w-36" />
          <col />
          <col className="w-40" />
          <col className="w-64" />
        </colgroup>
        <thead className="sr-only">
          <tr>
            <th scope="col">Kind</th>
            <th scope="col">Target</th>
            <th scope="col">Size</th>
            <th scope="col">Notes</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const s = sizeOf(r);
            return (
              <tr key={i} data-usage-dim={r.dim ? '' : undefined} className="align-top">
                <td className="py-1 pr-2 text-text-muted">{r.kind}</td>
                <td className="py-1 pr-2 [overflow-wrap:anywhere]">{r.mono ? <Mono>{r.what}</Mono> : r.what}</td>
                <td className="py-1 pr-2 tabular-nums">{s.size}</td>
                <td className={cn('py-1', SUB)}>{s.note}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** A folder's size and its words: "≥ 1.2 TiB" with "the figure is a lower bound", or "measured 3 h ago". */
function folderFig(f: Folder, now: Date): { size: React.ReactNode; note: string; dim: boolean } {
  if (!isNum(f.alloc_bytes)) return { size: <NotMeasured />, note: f.note || '', dim: false };
  const dim = isStale(f.measured_at, now);
  // Always its age, a lower bound's too (the old sizeHtml).
  const age = f.measured_at ? 'measured ' + ageText(f.measured_at, now) : '';
  const note = f.partial ? ['the figure is a lower bound', age].filter(Boolean).join(' · ') : age;
  return { size: ge(f.partial, fmtBytes(f.alloc_bytes)).text, note, dim };
}

/** A reason without its "not measured" prefix, for beside the "not measured" figure (the old sizeHtml's strip). */
function afterNotMeasured(why: string): string {
  return why.replace(/^(not measured:? ?)+/i, '');
}

function Folders({ folders, now, wide }: { folders: Folder[]; now: Date; wide: boolean }) {
  if (!wide) {
    return (
      <ul className="divide-y divide-border rounded border border-border bg-surface px-3">
        {folders.map((f) => {
          const x = folderFig(f, now);
          const used = (f.used_by || []).length ? 'used by ' + f.used_by.join(', ') : '';
          return (
            <li key={f.server + ':' + f.id} data-usage-item="" data-usage-dim={x.dim ? '' : undefined} className="py-2">
              <div data-usage-l1="" className="flex items-start gap-2">
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{f.name || f.id}</span>{' '}
                <span className="max-w-[60%] shrink-0 text-right text-sm font-semibold [overflow-wrap:anywhere]">{x.size}</span>
              </div>
              <div data-usage-l2="" className={SUB}>
                {[x.note, used].filter(Boolean).join(' · ')}
              </div>
            </li>
          );
        })}
      </ul>
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-text-muted">
            <th scope="col" className="py-1 pr-2 font-medium">
              Folder
            </th>
            <th scope="col" className="py-1 pr-2 font-medium">
              Size
            </th>
            <th scope="col" className="py-1 font-medium">
              Used by
            </th>
          </tr>
        </thead>
        <tbody>
          {folders.map((f) => {
            const x = folderFig(f, now);
            // Beside "not measured" in the same cell: the reason without that prefix again.
            const note = isNum(f.alloc_bytes) ? x.note : afterNotMeasured(x.note);
            return (
              <tr key={f.server + ':' + f.id} data-usage-dim={x.dim ? '' : undefined} className="border-t border-border align-top">
                <td className="py-1 pr-2 [overflow-wrap:anywhere]">
                  {f.name || f.id} <Mono className={SUB}>{f.id}</Mono>
                </td>
                <td className="py-1 pr-2 tabular-nums">
                  {x.size}
                  {note ? <span className={SUB}>{' ' + note}</span> : null}
                </td>
                <td className="py-1 [overflow-wrap:anywhere]">{(f.used_by || []).join(', ') || '—'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
