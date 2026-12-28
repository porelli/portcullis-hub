'use client';

/**
 * Plan 5 Task 12: <UsageHead> (data-usage-head), the old headerHtml strip
 * in words (web/usage.js; usage.html's strip) for the picked server:
 * "This server: 8 CPUs, 31.3 GiB" (a worker: its name), its apps' CPU and
 * memory, core's on the primary, the containers not shown and the ones
 * over the 256-container limit. A stale sample (no successful sweep for the
 * next sweep's longest wait plus 15 s: 30 s while watched, 75 s otherwise,
 * contract §11.11) is dimmed with its words; an unverified
 * engine shows the old warning. Every value is a text node.
 */
import type { UsageView } from '@portcullis/api';
import { cn } from '@portcullis/ui';
import { fmtBytes, fmtCores, fmtNum } from '../../lib/usage/format';

const isNum = (v: unknown): v is number => typeof v === 'number' && isFinite(v);

export const STALE_WORDS = 'stale: no new sample came when one was due, these are the last figures';

export function UsageHead({ view, server = 'primary' }: { view: UsageView; server?: string }) {
  const srv = view.hosts?.[server] ? server : 'primary';
  const host = view.hosts?.[srv];
  let appsMem: number | null = null;
  let appsCPU: number | null = null;
  for (const g of view.apps || []) {
    if ((g.server || 'primary') !== srv) continue;
    if (isNum(g.totals.mem_bytes)) appsMem = (appsMem ?? 0) + g.totals.mem_bytes;
    if (isNum(g.totals.cpu_cores)) appsCPU = (appsCPU ?? 0) + g.totals.cpu_cores;
  }
  const core = view.core?.totals;
  const label = srv === 'primary' ? 'This server' : host?.name || srv;
  const cpus = host && isNum(host.cpus) ? fmtNum(host.cpus).text + ' CPUs' : 'not measured';
  const notShown = view.not_shown || 0;
  const over = view.over_limit || 0;

  return (
    <div data-usage-head="" className="space-y-2">
      <p
        data-usage-strip=""
        data-usage-dim={view.stale ? '' : undefined}
        className={cn('flex flex-wrap gap-x-5 gap-y-1 text-sm', view.stale && 'text-text-muted')}
      >
        <span>
          {label + ': '}
          <strong className="font-semibold">{cpus + ', ' + fmtBytes(host ? host.memory_bytes : null).text}</strong>
        </span>
        <span>
          {'Apps: '}
          <strong className="font-semibold">{fmtCores(appsCPU).text + ', ' + fmtBytes(appsMem).text}</strong>
        </span>
        {srv === 'primary' ? (
          <span>
            {'Core: '}
            <strong className="font-semibold">{fmtCores(core?.cpu_cores).text + ', ' + fmtBytes(core?.mem_bytes).text}</strong>
          </span>
        ) : null}
        {notShown > 0 ? (
          <span className="text-text-muted">
            {fmtNum(notShown).text + (notShown === 1 ? ' other container on this engine is not shown' : ' other containers on this engine are not shown')}
          </span>
        ) : null}
        {over > 0 ? <span className="text-text-muted">{fmtNum(over).text + ' not measured: over the 256-container limit'}</span> : null}
        {view.stale ? (
          <span data-usage-stale="" className="text-warn-text">
            {STALE_WORDS}
          </span>
        ) : null}
      </p>
      {view.engine && view.engine.verified === false ? (
        <p data-usage-engine="" role="alert" className="rounded-md border border-warn/60 bg-warn/10 px-3 py-2 text-sm text-text">
          {'The container engine is not verified: ' + (view.engine.why || '') + '. The figures below are the last ones measured.'}
        </p>
      ) : null}
    </div>
  );
}
