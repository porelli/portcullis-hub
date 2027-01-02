'use client';

/**
 * <KernelGroups groups dropped>: host care's kernel error groups (contract
 * §21.6), worst first as the model orders them: the first 5, then "Show
 * all (N)". Each row (data-hc-group): the severity badge, the category in
 * words, the subject (and the container's short id), the count, the first
 * and last time (the server's zone), and the redacted sample. Every value
 * is a text node that wraps anywhere (a phone never scrolls sideways).
 */
import * as React from 'react';
import { Badge, Button, Mono } from '@portcullis/ui';
import type { KernelRow } from '../../../lib/host-care/model';

export const KERNEL_SHOWN = 5;

const CATEGORY: Record<KernelRow['category'], string> = {
  io_error: 'Disk I/O errors',
  fs_readonly: 'Filesystem turned read-only',
  oom_kill: 'Out of memory: a process was killed',
  machine_check: 'Hardware error (machine check)',
  segfault: 'A process crashed (segfault)',
};

const times = (n: number) => (n === 1 ? 'once' : `${n} times`);

export function KernelGroups({ groups, dropped }: { groups: KernelRow[]; dropped: number }) {
  const [all, setAll] = React.useState(false);
  const titleId = React.useId();
  if (!groups.length && !dropped) return null;
  const shown = all ? groups : groups.slice(0, KERNEL_SHOWN);
  return (
    <div data-hc-kernel="" className="min-w-0 space-y-2">
      <h4 id={titleId} className="text-sm font-medium">
        Kernel errors ({groups.length})
      </h4>
      <ul aria-labelledby={titleId} className="min-w-0 space-y-2">
        {shown.map((g) => (
          <li key={g.id} data-hc-group={g.id} className="min-w-0 rounded border border-border p-2 text-sm">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Badge variant={g.tone} data-hc-badge="">
                {g.severity}
              </Badge>
              {/* §21.18: a category a newer hostcare adds shows as it came. */}
              <span className="font-medium [overflow-wrap:anywhere]">{CATEGORY[g.category] ?? g.category}</span>
              <span className="min-w-0 [overflow-wrap:anywhere]">
                on <Mono>{g.subject}</Mono>
                {g.container ? (
                  <>
                    {' '}
                    in container <Mono>{g.container}</Mono>
                  </>
                ) : null}
              </span>
            </div>
            <p className="mt-1 text-text-muted [overflow-wrap:anywhere]">
              {times(g.count)} · first {g.firstAt} · last {g.lastAt}
            </p>
            <Mono className="mt-1 block whitespace-normal text-xs [overflow-wrap:anywhere]">{g.sample}</Mono>
          </li>
        ))}
      </ul>
      {groups.length > KERNEL_SHOWN && !all ? (
        <Button type="button" variant="outline" size="sm" onClick={() => setAll(true)}>
          Show all ({groups.length})
        </Button>
      ) : null}
      {dropped > 0 ? (
        <p className="text-xs text-text-muted">
          {dropped === 1 ? '1 older group was dropped' : `${dropped} older groups were dropped`} (host care keeps the newest 50).
        </p>
      ) : null}
    </div>
  );
}
