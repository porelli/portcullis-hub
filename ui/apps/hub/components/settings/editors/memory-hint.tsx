'use client';

/**
 * <MemoryHint o usage>: the old memoryHintHtml (contract §13.18, pinned
 * by TestSettingsMemoryHint): one line per choice of an option with
 * profile_memory (data-mem-hint="<choice>"), "On adds up to 2 GiB of
 * memory (a, b)", in the warn colour with ⚠ and "…: more than this
 * server has free (1.4 GiB)" when it is more than the primary server's
 * free memory (GET /api/usage; unknown: no warning). Never blocks
 * anything. Text only.
 */
import * as React from 'react';
import type { UsageView } from '@portcullis/api';
import type { EditorOption } from './option-field';

/** Bytes as MiB / GiB (one decimal when not whole), the old fmtMem. */
export function fmtMem(n: number): string {
  const g = n / 2 ** 30;
  if (g >= 1) return (Number.isInteger(g) ? String(g) : g.toFixed(1)) + ' GiB';
  return Math.round(n / 1048576) + ' MiB';
}

/** The primary server's memory minus what is in use (the old hostFreeMemory); null when not known. */
export function freeMemory(usage: UsageView | null | undefined): number | null {
  const p = usage && usage.hosts ? usage.hosts.primary : undefined;
  if (p && typeof p.memory_bytes === 'number' && typeof p.mem_used_bytes === 'number') return p.memory_bytes - p.mem_used_bytes;
  return null;
}

export function MemoryHint({ o, usage }: { o: Pick<EditorOption, 'options' | 'profile_memory'>; usage: UsageView | null | undefined }) {
  const pm = o.profile_memory;
  if (!pm) return null;
  const free = freeMemory(usage);
  const lines: React.ReactNode[] = [];
  for (const c of o.options || []) {
    const m = pm[c.value];
    if (!m) continue;
    let t = (c.label || c.value) + ' adds up to ' + fmtMem(m.bytes) + ' of memory (' + (m.services || []).join(', ') + ')';
    if ((m.unlimited || []).length) t += ', plus ' + m.unlimited!.join(', ') + ' without a memory limit';
    const low = typeof free === 'number' && m.bytes > free;
    if (low) t += ': more than this server has free (' + fmtMem(Math.max(free, 0)) + ')';
    lines.push(
      <div key={c.value} data-mem-hint={c.value} className={low ? 'text-sm text-warn-text' : 'text-sm text-text-muted'}>
        {low && <span aria-hidden="true">⚠ </span>}
        {t + '.'}
      </div>
    );
  }
  return lines.length ? <>{lines}</> : null;
}
