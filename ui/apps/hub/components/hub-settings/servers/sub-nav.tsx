'use client';

/**
 * <SubNav current nodes onPick> (Kubernetes only; the mockup's sub_nav):
 * the Servers tab's two pills, role="tablist": "Cluster nodes" with the
 * node count (once known) and "High availability". The current pill
 * controls its panel (#servers-root or #ha-section). Picking the other
 * one calls onPick; the section keeps the sub in state and replaces the
 * URL (sectionHref('servers', {sub})), never pushing. Left / Right move
 * between the pills.
 */
import * as React from 'react';
import { cn } from '@portcullis/ui';

export type ServersSub = 'servers' | 'ha';

const SUBS: readonly (readonly [ServersSub, string, string])[] = [
  ['servers', 'Cluster nodes', 'servers-root'],
  ['ha', 'High availability', 'ha-section'],
];

const PILL =
  'inline-flex min-h-[var(--pc-touch)] items-center gap-1 rounded-full border px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus';

export interface SubNavProps {
  current: ServersSub;
  /** The cluster nodes listed (undefined until the list is read). */
  nodes?: number;
  onPick: (sub: ServersSub) => void;
}

export function SubNav({ current, nodes, onPick }: SubNavProps) {
  const refs = React.useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: React.KeyboardEvent, i: number) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const j = (i + (e.key === 'ArrowRight' ? 1 : SUBS.length - 1)) % SUBS.length;
    refs.current[j]?.focus();
    onPick(SUBS[j]![0]);
  };
  return (
    <div role="tablist" aria-label="Servers" data-srv-subnav="" className="flex flex-wrap gap-2">
      {SUBS.map(([k, text, panel], i) => {
        const on = k === current;
        return (
          <button
            key={k}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="tab"
            data-srv-sub={k}
            aria-selected={on}
            aria-controls={on ? panel : undefined}
            tabIndex={on ? 0 : -1}
            onClick={() => !on && onPick(k)}
            onKeyDown={(e) => onKey(e, i)}
            className={cn(PILL, on ? 'border-accent bg-accent/10 text-text' : 'border-border text-text-muted hover:text-text')}
          >
            {text}
            {k === 'servers' && nodes !== undefined ? <span className="text-xs tabular-nums text-text-muted">{' ' + nodes}</span> : null}
          </button>
        );
      })}
    </div>
  );
}
