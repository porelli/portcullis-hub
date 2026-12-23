'use client';

/**
 * Bypass badges (contract §11.7 "bypass"): what an instance skips of
 * Portcullis's normal protection. <BypassButton> is an amber outline
 * button with the badge's words; it opens <BypassDetails> (each host and
 * path, the router, its TLS tier, why and the admin's note), drawn below
 * the row. Which ones are open is kept outside the components (the old
 * bypassOpen set), so a poll's re-render or a remount keeps them open.
 * Display only.
 */
import * as React from 'react';
import type { Bypass, InstanceView } from '@portcullis/api';
import { Mono, cn } from '@portcullis/ui';
import { bypassDetails, bypassLabel } from '../../lib/apps/bypass';

/** 'access': the instance's Access tab, where every panel is always shown (`shown`). */
export type BypassScope = 'line' | 'page' | 'access';

const openSet = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function toggle(key: string) {
  if (openSet.has(key)) openSet.delete(key);
  else openSet.add(key);
  version++;
  listeners.forEach((l) => l());
}

/** For tests: close every panel. */
export function resetBypassOpen() {
  openSet.clear();
  version++;
  listeners.forEach((l) => l());
}

function useOpen(key: string): boolean {
  React.useSyncExternalStore(
    subscribe,
    () => version,
    () => 0
  );
  return openSet.has(key);
}

function keyOf(scope: BypassScope, id: string, i: number) {
  return `${scope}-${id}-${i}`;
}

export function bypassDetailsId(scope: BypassScope, id: string, i: number) {
  return 'bypass-' + keyOf(scope, id, i);
}

export function BypassButton({ b, inst, scope, i }: { b: Bypass; inst: InstanceView; scope: BypassScope; i: number }) {
  const key = keyOf(scope, inst.id, i);
  const open = useOpen(key);
  return (
    <button
      type="button"
      className="inline-flex items-center rounded-full border border-warn bg-transparent px-2.5 text-xs font-medium text-warn-text hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
      style={{ minHeight: 'var(--pc-touch)' }}
      aria-expanded={open}
      aria-controls={bypassDetailsId(scope, inst.id, i)}
      data-bypass-toggle={key}
      data-bypass-kind={b.kind}
      onClick={() => toggle(key)}
    >
      {bypassLabel(b)}
    </button>
  );
}

/** One badge's details panel: in the DOM always (aria-controls), hidden while closed. */
export function BypassDetails({
  b,
  inst,
  scope,
  i,
  className,
  shown = false,
  heading = 'h5',
}: {
  b: Bypass;
  inst: InstanceView;
  scope: BypassScope;
  i: number;
  className?: string;
  /** Always shown, with no toggle (the Access tab). */
  shown?: boolean;
  /** The label's heading level: h5 under a row, h3 inside a card's h2 (the Access tab). */
  heading?: 'h3' | 'h5';
}) {
  const key = keyOf(scope, inst.id, i);
  const open = useOpen(key) || shown;
  const Heading = heading;
  const d = bypassDetails(b);
  const hosts = b.hosts || [];
  return (
    <div
      id={bypassDetailsId(scope, inst.id, i)}
      data-bypass-details={key}
      data-bypass-kind={b.kind}
      hidden={!open}
      className={cn('rounded-md border border-warn/60 bg-surface-2 p-3 text-sm', className)}
    >
      <Heading className="mb-2 font-semibold">{bypassLabel(b)}</Heading>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
        <dt className="text-text-muted">{d.hostLabel}</dt>
        <dd>
          {hosts.length
            ? hosts.map((h, n) => (
                <React.Fragment key={h}>
                  {n > 0 && ', '}
                  <Mono>{h}</Mono>
                </React.Fragment>
              ))
            : d.host}
        </dd>
        <dt className="text-text-muted">Paths</dt>
        <dd>
          {(b.paths || []).length ? (
            d.paths.map((p, n) => (
              <React.Fragment key={p}>
                {n > 0 && ', '}
                <Mono>{p}</Mono>
              </React.Fragment>
            ))
          ) : b.rule ? (
            <>
              rule <Mono>{b.rule}</Mono>
            </>
          ) : (
            d.paths[0]
          )}
        </dd>
        {d.router && (
          <>
            <dt className="text-text-muted">Router</dt>
            <dd>
              <Mono>{d.router}</Mono>
            </dd>
          </>
        )}
        <dt className="text-text-muted">TLS tier</dt>
        <dd>{d.tier}</dd>
        <dt className="text-text-muted">Why</dt>
        <dd>
          {d.why}
          {d.note && (
            <div className="mt-0.5 text-xs text-text-muted" data-bypass-note="">
              “{d.note}”
            </div>
          )}
        </dd>
      </dl>
    </div>
  );
}
