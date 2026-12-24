'use client';

/**
 * Plan 5 Task 12: the figure cells By app and By container share (the old
 * cpuHtml, memBarHtml, netHtml, blkHtml, pidsHtml and offCellsHtml in
 * web/usage.js). Every value is a text node; null is "not measured",
 * never 0; "≥" marks a lower bound (a partial total). The memory bar is
 * an SVG whose width is an attribute (no style attribute: CSP).
 */
import * as React from 'react';
import { cn } from '@portcullis/ui';
import type { UsageHost, UsageSample } from '../../lib/usage/instance';
import { fmtBytes, fmtNum, fmtPct, fmtRate, ge } from '../../lib/usage/format';
import { cpuCell, memBar } from '../../lib/usage/rows';

const isNum = (v: unknown): v is number => typeof v === 'number' && isFinite(v);

/** Muted words under or beside a figure. */
export const SUB = 'text-text-muted text-xs';

/** "not measured": the Hub has no figure (the reason is on the row). */
export function NotMeasured() {
  return (
    <span className="usage-nm" title="no figure: see the reason on the row">
      not measured
    </span>
  );
}

/** A stopped container's cell (it isn't sampled). */
export function Off() {
  return <span className={SUB}>—</span>;
}

export function CpuFig({ s, host, partial = false }: { s: UsageSample; host?: UsageHost | null; partial?: boolean }) {
  const c = cpuCell(s, host, partial);
  if (c.value.nm) return <NotMeasured />;
  return (
    <span className="whitespace-nowrap">
      {c.value.text}
      {c.share ? <span className={SUB}>{' ' + c.share}</span> : null}
    </span>
  );
}

/** The memory bar: amber at 80 %, red at 90 % of the limit; grey without one (against the host's memory). */
export function MemBar({ pct, tone }: { pct: number; tone: string }) {
  return (
    <svg className={'usage-bar usage-bar-' + tone} viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <rect className="usage-bar-track" x="0" y="0" width="100" height="6" rx="3" />
      <rect className="usage-bar-fill" x="0" y="0" width={pct.toFixed(1)} height="6" rx="3" />
    </svg>
  );
}

export function MemFig({ s, host, partial = false }: { s: UsageSample; host?: UsageHost | null; partial?: boolean }) {
  if (!isNum(s.mem_bytes)) return <NotMeasured />;
  const b = memBar(s, host);
  const limited = isNum(s.mem_limit_bytes) && s.mem_limit_bytes > 0;
  return (
    <span className="block min-w-0" data-usage-mem={b.tone}>
      <MemBar pct={b.pct} tone={b.tone} />
      {ge(partial, fmtBytes(s.mem_bytes)).text}
      {limited ? (
        <>
          {' / ' + fmtBytes(s.mem_limit_bytes).text}
          <span className={SUB}>{' ' + fmtPct(b.pct).text}</span>
        </>
      ) : (
        <span className={SUB}>{s.mem_limit_bytes === 0 ? ' no limit' : ' partly unlimited'}</span>
      )}
    </span>
  );
}

/** Two rates on two lines ("↓ 1.2 MiB/s", "↑ 610 KiB/s"); not measured when both are null. */
function Pair({ a, b, la, lb, partial }: { a: number | null; b: number | null; la: string; lb: string; partial: boolean }) {
  if (!isNum(a) && !isNum(b)) return <NotMeasured />;
  return (
    <span className="whitespace-nowrap">
      {la + ' ' + ge(partial, fmtRate(a)).text}
      <br />
      {lb + ' ' + ge(partial, fmtRate(b)).text}
    </span>
  );
}

export function NetFig({ s, partial = false }: { s: UsageSample; partial?: boolean }) {
  return <Pair a={s.net_rx_bps} b={s.net_tx_bps} la="↓" lb="↑" partial={partial} />;
}

export function BlkFig({ s, partial = false }: { s: UsageSample; partial?: boolean }) {
  return <Pair a={s.blk_read_bps} b={s.blk_write_bps} la="r" lb="w" partial={partial} />;
}

export function PidsFig({ s, partial = false }: { s: UsageSample; partial?: boolean }) {
  if (!isNum(s.pids)) return <NotMeasured />;
  return <span>{ge(partial, fmtNum(s.pids)).text + (isNum(s.pids_limit) && s.pids_limit > 0 ? ' / ' + fmtNum(s.pids_limit).text : '')}</span>;
}

/** A status badge's tone (the old usage-status-* classes). */
export function statusTone(status: string): 'ok' | 'off' | 'info' | 'bad' | 'warn' {
  return status === 'running' ? 'ok' : status === 'stopped' ? 'off' : status === 'not_measured' ? 'info' : status === 'job_failed' ? 'bad' : 'warn';
}

const TONE: Record<string, string> = {
  ok: 'border-success/50 text-success-text',
  off: 'border-border text-text-muted',
  info: 'border-accent/50 text-accent',
  bad: 'border-danger/50 text-danger-text',
  warn: 'border-warn/60 text-warn-text',
};

/** A small badge in words (status, "OOM killed"). */
export function Badge({ tone, children, ...rest }: { tone: string; children: React.ReactNode } & React.HTMLAttributes<HTMLSpanElement>) {
  return (
    <span {...rest} className={cn('inline-flex items-center rounded-full border px-2 text-xs font-medium', TONE[tone])}>
      {children}
    </span>
  );
}
