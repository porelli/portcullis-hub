'use client';

/**
 * The Marketplace's two chip rows (marketplace.html): the categories (one
 * at a time, "All" first, each with its count) and the filters (any
 * number). Both rows wrap from md up and scroll sideways on the phone;
 * every chip is a 44 px touch target with its state in aria-pressed.
 */
import * as React from 'react';
import { cn } from '@portcullis/ui';
import type { MktFilters } from '../../lib/marketplace/model';

/** The filters in the old order, with their labels (web/marketplace.js FILTERS). */
export const FILTERS: Array<[keyof MktFilters, string]> = [
  ['works', 'Works here'],
  ['sso', 'SSO'],
  ['ai', 'AI'],
  ['multi', 'Multi-instance'],
  ['noweb', 'No web page'],
  ['installed', 'Installed'],
];

export const NO_FILTERS: MktFilters = { works: false, sso: false, ai: false, multi: false, noweb: false, installed: false };

export interface CategoryChip {
  slug: string;
  label: string;
  count: number;
}

const ROW = 'flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-1 md:flex-wrap md:overflow-visible';
const CHIP =
  'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus';
const OFF = 'border-border bg-surface text-text hover:bg-surface-2';
const ON = 'border-accent bg-accent/15 text-text';

function Chip({
  pressed,
  onClick,
  children,
  ...hooks
}: {
  pressed: boolean;
  onClick: () => void;
  children: React.ReactNode;
} & Record<`data-${string}`, string>) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(CHIP, pressed ? ON : OFF)}
      style={{ minHeight: 'var(--pc-touch)' }}
      {...hooks}
    >
      {children}
    </button>
  );
}

function RowLabel({ children }: { children: React.ReactNode }) {
  return <span className="mr-1 shrink-0 whitespace-nowrap text-xs text-text-muted">{children}</span>;
}

export function CategoryChips({
  cats,
  total,
  value,
  onChange,
}: {
  cats: CategoryChip[];
  total: number;
  value: string;
  onChange: (slug: string) => void;
}) {
  const all: CategoryChip[] = [{ slug: '', label: 'All', count: total }, ...cats];
  return (
    <div role="group" aria-label="Categories" className={ROW}>
      <RowLabel>Category</RowLabel>
      {all.map((c) => (
        <Chip key={c.slug} data-mkt-cat={c.slug} pressed={value === c.slug} onClick={() => onChange(c.slug)}>
          {c.label} <span className="text-xs tabular-nums text-text-muted">{c.count}</span>
        </Chip>
      ))}
    </div>
  );
}

export function FilterChips({
  value,
  onToggle,
  withCompat,
}: {
  value: MktFilters;
  onToggle: (key: keyof MktFilters) => void;
  /** Some template has a verdict for this server: "Works here" shows. */
  withCompat: boolean;
}) {
  return (
    <div role="group" aria-label="Filters" className={ROW}>
      <RowLabel>Only</RowLabel>
      {FILTERS.filter(([k]) => withCompat || k !== 'works').map(([k, label]) => (
        <Chip key={k} data-mkt-toggle={k} pressed={value[k]} onClick={() => onToggle(k)}>
          {label}
        </Chip>
      ))}
    </div>
  );
}
