'use client';

/**
 * Plan 5 Task 12: <ByApp>, the Usage page's By app view (web/usage.js
 * appsTableHtml, groupRowHtml, containerRowsHtml; usage.html's By app
 * frames). One row per app, then the compose projects Portcullis doesn't
 * manage, then core: sortable header buttons (data-usage-sort, aria-sort),
 * a caret (data-usage-toggle, aria-expanded) that opens the group's
 * container rows, the status words under the name, memory bars against
 * the limit and "≥" lower bounds. A setup job's row carries
 * data-usage-job; a done one is dimmed (it ran and finished, as it
 * should). Below md each group is a card, sorted with a "Sort by" select.
 * The sort and the open groups live here, so they survive a poll.
 */
import * as React from 'react';
import Link from 'next/link';
import type { UsageView } from '@portcullis/api';
import { Mono, cn, useMediaQuery } from '@portcullis/ui';
import type { UsageContainer, UsageHost } from '../../lib/usage/instance';
import { STATUS_WORDS, fmtBytes, fmtNum, jobsDoneText } from '../../lib/usage/format';
import { appRows, cpuCell, doneJob, stateText, type AppRow } from '../../lib/usage/rows';
import { instanceHref } from '../../lib/updates/format';
import { Badge, BlkFig, CpuFig, MemFig, NetFig, Off, PidsFig, SUB, statusTone } from './cells';

type Dir = 'asc' | 'desc';

const COLS: [string, string][] = [
  ['name', 'App'],
  ['cpu', 'CPU'],
  ['mem', 'Memory'],
  ['net', 'Net ↓/↑'],
  ['blk', 'Disk IO r/w'],
  ['pids', 'PIDs'],
];

export const BY_APP_FOOT =
  '“not measured” means the Hub has no figure; “≥” marks a lower bound. Memory bars turn amber at 80 % and red at 90 % of the limit; grey means no limit (against the host\'s memory).';

const hostOf = (v: UsageView, server: string): UsageHost | null => v.hosts?.[server || 'primary'] ?? null;

/** The group's name: a link to the app's Usage tab; a project or core in bold. */
function Name({ r }: { r: AppRow }) {
  return (
    <span data-usage-name="">
      {r.kind === 'app' ? (
        <Link href={instanceHref(r.instance, 'usage')} className="font-medium text-accent underline-offset-2 hover:underline">
          {r.name}
        </Link>
      ) : (
        <strong className="font-semibold">{r.name}</strong>
      )}
    </span>
  );
}

function Template({ r }: { r: AppRow }) {
  const t = r.kind === 'unknown' ? 'not managed by Portcullis' : r.template || '';
  return t ? <span data-usage-tmpl="" className={SUB}>{' ' + t}</span> : null;
}

/** The old statusHtml: the status badge, "· 3 setup jobs done", the why. */
function Status({ r }: { r: AppRow }) {
  const done = jobsDoneText(r.jobsDone);
  return (
    <div data-usage-status="" className="mt-0.5 flex flex-wrap items-center gap-x-1 text-xs">
      <Badge tone={statusTone(r.status)}>{STATUS_WORDS[r.status] || r.status}</Badge>
      {done ? <span className="text-text-muted">{' · ' + done}</span> : null}
      {r.why ? <span className="text-text-muted">{' ' + r.why}</span> : null}
    </div>
  );
}

function Caret({ r, open, onToggle }: { r: AppRow; open: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      className="inline-flex min-h-[var(--pc-touch)] min-w-[var(--pc-touch)] items-center justify-center rounded text-text-muted hover:bg-surface-2"
      data-usage-toggle={r.key}
      aria-expanded={open}
      aria-label={'Containers of ' + r.name}
      onClick={onToggle}
    >
      <span aria-hidden="true">{open ? '▾' : '▸'}</span>
    </button>
  );
}

/** A container's name: "app.1" or a helper's "setup ×3", its state words, its error, "OOM killed". */
function CtrName({ c }: { c: UsageContainer }) {
  return (
    <>
      <Mono className="text-xs">{c.service}</Mono>
      <span className={SUB}>{c.helper ? ' ×' + fmtNum(c.number).text : '.' + fmtNum(c.number).text}</span>
      <span className={SUB}>{' ' + stateText(c)}</span>
      {c.error ? <span className={SUB}>{' ' + c.error}</span> : null}
      {c.oom_killed ? (
        <>
          {' '}
          <Badge tone="warn">OOM killed</Badge>
        </>
      ) : null}
    </>
  );
}

/** A setup job's hooks: data-usage-job (its state), data-usage-dim when done. */
const jobProps = (c: UsageContainer) => ({
  'data-usage-job': c.job ? c.job_state || '' : undefined,
  'data-usage-dim': doneJob(c) ? '' : undefined,
});

function TableRows({ r, host, open, onToggle }: { r: AppRow; host: UsageHost | null; open: boolean; onToggle: () => void }) {
  const t = r.totals;
  return (
    <>
      <tr data-usage-row={r.key} className="border-b border-border align-top">
        <td className="p-2">
          <div className="flex items-start gap-1">
            <Caret r={r} open={open} onToggle={onToggle} />
            <div className="min-w-0 pt-2">
              <Name r={r} />
              <Template r={r} />
              <Status r={r} />
            </div>
          </div>
        </td>
        <td className="p-2 pt-4">
          <CpuFig s={t} host={host} partial={r.partial} />
        </td>
        <td className="p-2 pt-4">
          <MemFig s={t} host={host} partial={r.partial} />
        </td>
        <td className="p-2 pt-4">
          <NetFig s={t} partial={r.partial} />
        </td>
        <td className="p-2 pt-4">
          <BlkFig s={t} partial={r.partial} />
        </td>
        <td className="p-2 pt-4">
          <PidsFig s={t} partial={r.partial} />
        </td>
      </tr>
      {open
        ? r.containers.map((c, i) => (
            <tr key={i} data-usage-crow="" {...jobProps(c)} className="border-b border-border align-top">
              <td className="p-2 pl-14">
                <CtrName c={c} />
              </td>
              {c.state === 'running' ? (
                <>
                  <td className="p-2">
                    <CpuFig s={c.sample} host={host} />
                  </td>
                  <td className="p-2">
                    <MemFig s={c.sample} host={host} />
                  </td>
                  <td className="p-2">
                    <NetFig s={c.sample} />
                  </td>
                  <td className="p-2">
                    <BlkFig s={c.sample} />
                  </td>
                  <td className="p-2">
                    <PidsFig s={c.sample} />
                  </td>
                </>
              ) : (
                [0, 1, 2, 3, 4].map((k) => (
                  <td key={k} className="p-2">
                    <Off />
                  </td>
                ))
              )}
            </tr>
          ))
        : null}
    </>
  );
}

/** A container's line in a card: "0.41 CPU · 1.4 GiB / 2.0 GiB", or its state words when it isn't running. */
function ctrLine(c: UsageContainer, host: UsageHost | null): string {
  if (c.state !== 'running') return '';
  const cpu = cpuCell(c.sample, host).value.text;
  const s = c.sample;
  const mem = fmtBytes(s.mem_bytes).text + (typeof s.mem_limit_bytes === 'number' && s.mem_limit_bytes > 0 ? ' / ' + fmtBytes(s.mem_limit_bytes).text : '');
  return cpu + ' · ' + mem;
}

function Card({ r, host, open, onToggle }: { r: AppRow; host: UsageHost | null; open: boolean; onToggle: () => void }) {
  const t = r.totals;
  const kv: [string, React.ReactNode][] = [
    ['CPU', <CpuFig key="cpu" s={t} host={host} partial={r.partial} />],
    ['Memory', <MemFig key="mem" s={t} host={host} partial={r.partial} />],
    ['Net ↓/↑', <NetFig key="net" s={t} partial={r.partial} />],
    ['Disk IO r/w', <BlkFig key="blk" s={t} partial={r.partial} />],
    ['PIDs', <PidsFig key="pids" s={t} partial={r.partial} />],
  ];
  return (
    <li data-usage-row={r.key} className="min-w-0 rounded-lg border border-border bg-surface p-3 text-sm">
      <div className="flex items-start gap-1">
        <Caret r={r} open={open} onToggle={onToggle} />
        <div className="min-w-0 break-words pt-2">
          <Name r={r} />
          <Template r={r} />
          <Status r={r} />
        </div>
      </div>
      <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2">
        {kv.map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="text-xs text-text-muted">{k}</dt>
            <dd className="min-w-0 break-words">{v}</dd>
          </div>
        ))}
      </dl>
      {open ? (
        <ul className="mt-2 divide-y divide-border border-t border-border">
          {r.containers.map((c, i) => (
            <li key={i} data-usage-crow="" {...jobProps(c)} className="flex flex-wrap items-baseline gap-x-2 py-2">
              <span className="min-w-0 break-all">
                <CtrName c={c} />
              </span>
              {c.state === 'running' ? (
                <>
                  {' '}
                  <span className="ml-auto text-xs">{ctrLine(c, host)}</span>
                </>
              ) : null}
            </li>
          ))}
          {!r.containers.length ? <li className="py-2 text-text-muted">No containers.</li> : null}
        </ul>
      ) : null}
    </li>
  );
}

const SORT_OPTIONS: [string, string][] = COLS.flatMap(([k, label]): [string, string][] =>
  k === 'name'
    ? [
        ['name:asc', label + ', A to Z'],
        ['name:desc', label + ', Z to A'],
      ]
    : [
        [k + ':desc', label + ', highest first'],
        [k + ':asc', label + ', lowest first'],
      ]
);

export function ByApp({ view }: { view: UsageView }) {
  const wide = useMediaQuery('(min-width: 768px)');
  const [sort, setSort] = React.useState('name');
  const [dir, setDir] = React.useState<Dir>('asc');
  const [open, setOpen] = React.useState<Record<string, boolean>>({});
  const sortId = React.useId();
  const rows = appRows(view, sort, dir);
  const noApps = !(view.apps || []).length;
  const toggle = (key: string) => setOpen((o) => ({ ...o, [key]: !o[key] }));

  // The old rule: a new numeric column starts highest first, App A to Z; the same column flips.
  const onSort = (k: string) => {
    let d: Dir = sort === k && dir === 'desc' ? 'asc' : 'desc';
    if (k === 'name' && sort !== k) d = 'asc';
    setSort(k);
    setDir(d);
  };

  const foot = (
    <p data-usage-foot="" className="mt-2 text-xs text-text-muted">
      {BY_APP_FOOT}
    </p>
  );

  if (!wide) {
    return (
      <div data-usage-apps="" className="min-w-0 space-y-3">
        <div className="flex items-center gap-2">
          <label htmlFor={sortId} className="text-sm text-text-muted">
            Sort by
          </label>
          <select
            id={sortId}
            className="min-h-[var(--pc-touch)] min-w-0 flex-1 rounded border border-border bg-surface px-2 text-sm text-text"
            value={sort + ':' + dir}
            onChange={(e) => {
              const [k, d] = e.target.value.split(':');
              setSort(k!);
              setDir(d as Dir);
            }}
          >
            {SORT_OPTIONS.map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </select>
        </div>
        {noApps ? <p className="text-sm text-text-muted">No app is running.</p> : null}
        <ul className="space-y-3">
          {rows.map((r) => (
            <Card key={r.key} r={r} host={hostOf(view, r.server)} open={!!open[r.key]} onToggle={() => toggle(r.key)} />
          ))}
        </ul>
        {foot}
      </div>
    );
  }

  return (
    <div data-usage-apps="" className="min-w-0">
      <div className="relative w-full overflow-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-border">
            <tr>
              {COLS.map(([k, label]) => (
                <th
                  key={k}
                  scope="col"
                  aria-sort={sort === k ? (dir === 'desc' ? 'descending' : 'ascending') : 'none'}
                  className="h-10 px-2 text-left align-middle font-medium text-text-muted"
                >
                  <button
                    type="button"
                    data-usage-sort={k}
                    className={cn('inline-flex min-h-[var(--pc-touch)] items-center gap-1 rounded px-1 hover:text-text', sort === k && 'text-text')}
                    onClick={() => onSort(k)}
                  >
                    {label}
                    {sort === k ? <span aria-hidden="true">{dir === 'desc' ? '▼' : '▲'}</span> : null}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {noApps ? (
              <tr>
                <td colSpan={COLS.length} className="p-4 text-center text-text-muted">
                  No app is running.
                </td>
              </tr>
            ) : null}
            {rows.map((r) => (
              <TableRows key={r.key} r={r} host={hostOf(view, r.server)} open={!!open[r.key]} onToggle={() => toggle(r.key)} />
            ))}
          </tbody>
        </table>
      </div>
      {foot}
    </div>
  );
}
