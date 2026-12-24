'use client';

/**
 * Plan 5 Task 12: <ByContainer>, the Usage page's By container view
 * (web/usage.js containersTableHtml; usage.html's By container frames,
 * notes §1.23). Every container of every group (apps, unknown projects,
 * core), filtered by the app's name, its id or the service
 * (data-usage-filter; "4 of 27 containers"). A DataTable with a Columns…
 * menu: Net, Disk IO and PIDs are hidden by default below 1600 px. A
 * stopped container's figures are "—"; a setup job's row carries
 * data-usage-job, a done one is dimmed. Below md one card per container.
 * The filter box is never re-created, so it keeps its focus and text
 * across a poll; the filter and the column choice live here.
 */
import * as React from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import type { UsageView } from '@portcullis/api';
import {
  DataTable,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
  Input,
  Mono,
  useMediaQuery,
} from '@portcullis/ui';
import type { UsageContainer, UsageHost } from '../../lib/usage/instance';
import { fmtBytes, fmtCores, fmtNum } from '../../lib/usage/format';
import { containerList, doneJob, stateText, type ContainerItem } from '../../lib/usage/rows';
import { Badge, BlkFig, CpuFig, MemFig, NetFig, Off, PidsFig, SUB } from './cells';

const isNum = (v: unknown): v is number => typeof v === 'number' && isFinite(v);

/** The columns the menu shows and hides (the rest are always shown). */
const OPTIONAL: [OptionalCol, string][] = [
  ['net', 'Net ↓/↑'],
  ['blk', 'Disk IO r/w'],
  ['pids', 'PIDs'],
];
type OptionalCol = 'net' | 'blk' | 'pids';

export const COLUMN_NOTE = 'Net and Disk IO columns are in the column menu (hidden by default at this width).';

/** The old Limits words: "mem 2.0 GiB, cpu 2.00 CPU, pids 2048" ("no limit" for each that has none). */
export function limitsText(c: UsageContainer): string {
  const l = c.limits || ({} as UsageContainer['limits']);
  return (
    'mem ' +
    (l.mem_bytes > 0 ? fmtBytes(l.mem_bytes).text : 'no limit') +
    ', cpu ' +
    (isNum(l.cpu_cores) ? fmtCores(l.cpu_cores).text : 'no limit') +
    ', pids ' +
    (l.pids > 0 ? fmtNum(l.pids).text : 'no limit')
  );
}

function CtrCell({ c }: { c: UsageContainer }) {
  return (
    <span className="break-all">
      <Mono className="text-xs">{c.service}</Mono>
      <span className={SUB}>{'.' + fmtNum(c.number).text}</span>{' '}
      <Mono className={SUB}>{c.id12 + ' · ' + stateText(c)}</Mono>
      {c.error ? <span className={SUB}>{' ' + c.error}</span> : null}
      {c.oom_killed ? (
        <>
          {' '}
          <Badge tone="warn">OOM killed</Badge>
        </>
      ) : null}
    </span>
  );
}

/** A figure cell: the figure while the container runs, else "—". */
const fig = (c: UsageContainer, node: React.ReactNode) => (c.state === 'running' ? node : <Off />);

export function ByContainer({ view }: { view: UsageView }) {
  const xl = useMediaQuery('(min-width: 1600px)');
  const [filter, setFilter] = React.useState('');
  const [chosen, setChosen] = React.useState<Partial<Record<OptionalCol, boolean>>>({});
  const shown = (k: OptionalCol) => chosen[k] ?? xl;
  const visibility = { net: shown('net'), blk: shown('blk'), pids: shown('pids') };
  const { rows, total } = containerList(view, filter);
  const hosts = view.hosts;
  const hostOf = React.useCallback((r: ContainerItem): UsageHost | null => hosts?.[r.server] ?? null, [hosts]);

  const columns = React.useMemo<ColumnDef<ContainerItem>[]>(
    () => [
      { id: 'app', header: 'App', cell: ({ row }) => <span className="break-words">{row.original.app}</span> },
      { id: 'container', header: 'Container', cell: ({ row }) => <CtrCell c={row.original.c} /> },
      { id: 'cpu', header: 'CPU', cell: ({ row }) => fig(row.original.c, <CpuFig s={row.original.c.sample} host={hostOf(row.original)} />) },
      { id: 'mem', header: 'Memory', cell: ({ row }) => fig(row.original.c, <MemFig s={row.original.c.sample} host={hostOf(row.original)} />) },
      { id: 'net', header: 'Net ↓/↑', cell: ({ row }) => fig(row.original.c, <NetFig s={row.original.c.sample} />) },
      { id: 'blk', header: 'Disk IO r/w', cell: ({ row }) => fig(row.original.c, <BlkFig s={row.original.c.sample} />) },
      { id: 'pids', header: 'PIDs', cell: ({ row }) => fig(row.original.c, <PidsFig s={row.original.c.sample} />) },
      { id: 'limits', header: 'Limits', cell: ({ row }) => <span className={SUB}>{limitsText(row.original.c)}</span> },
    ],
    [hostOf]
  );

  const rowProps = (r: ContainerItem) => ({
    'data-usage-ctr': '',
    'data-usage-job': r.c.job ? r.c.job_state || '' : undefined,
    'data-usage-dim': doneJob(r.c) ? '' : undefined,
  });

  const renderCard = (r: ContainerItem) => {
    const c = r.c;
    const host = hostOf(r);
    const kv: [string, React.ReactNode][] = [
      ['CPU', <CpuFig key="cpu" s={c.sample} host={host} />],
      ['Memory', <MemFig key="mem" s={c.sample} host={host} />],
    ];
    if (visibility.net) kv.push(['Net ↓/↑', <NetFig key="net" s={c.sample} />]);
    if (visibility.blk) kv.push(['Disk IO r/w', <BlkFig key="blk" s={c.sample} />]);
    if (visibility.pids) kv.push(['PIDs', <PidsFig key="pids" s={c.sample} />]);
    return (
      <div className="min-w-0 rounded-lg border border-border bg-surface p-3 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <Mono data-usage-ctr-name="" className="break-all font-semibold">
            {c.service + (c.helper ? ' ×' : '.') + fmtNum(c.number).text}
          </Mono>
          {c.oom_killed ? <Badge tone="warn">OOM killed</Badge> : null}
        </div>
        <div data-usage-ctr-sub="" className="break-all font-mono text-xs text-text-muted">
          {r.app + ' · ' + c.id12 + ' · ' + stateText(c)}
        </div>
        {c.error ? <div className={SUB}>{c.error}</div> : null}
        {c.state === 'running' ? (
          <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2">
            {kv.map(([k, v]) => (
              <div key={k} className="min-w-0">
                <dt className="text-xs text-text-muted">{k}</dt>
                <dd className="min-w-0 break-words">{v}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        <div data-usage-limits="" className="mt-1 text-xs text-text-muted">
          {'Limits: ' + limitsText(c)}
        </div>
      </div>
    );
  };

  return (
    <div data-usage-containers="" className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="w-full max-w-sm">
          <Input
            type="search"
            data-usage-filter=""
            placeholder="Filter by app or service"
            aria-label="Filter by app or service"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </div>
        <span data-usage-count="" className="text-sm text-text-muted" aria-live="polite">
          {rows.length + ' of ' + total + (total === 1 ? ' container' : ' containers')}
        </span>
      </div>
      {rows.length ? (
        <DataTable columns={columns} data={rows} columnVisibility={visibility} rowProps={rowProps} renderCard={renderCard} />
      ) : (
        <p data-usage-none="" className="p-4 text-center text-sm text-text-muted">
          No container matches.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-muted">
        {!xl ? <span data-usage-colnote="">{COLUMN_NOTE}</span> : null}
        {/* Not modal: a modal Radix menu aria-hides the page behind it while
            its links and buttons stay focusable (axe aria-hidden-focus), and
            the table should show each column as it is ticked. Escape and an
            outside click still close it. */}
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button type="button" data-usage-columns="" className="min-h-[var(--pc-touch)] rounded px-1 text-accent underline-offset-2 hover:underline">
              Columns…
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {OPTIONAL.map(([k, label]) => (
              <DropdownMenuCheckboxItem key={k} checked={visibility[k]} onCheckedChange={(on) => setChosen((c) => ({ ...c, [k]: on === true }))}>
                {label}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}
