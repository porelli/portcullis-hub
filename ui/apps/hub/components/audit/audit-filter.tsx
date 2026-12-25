'use client';

/**
 * <AuditFilter> (the old <select id="pd-audit-filter"
 * data-on="audit-filter">, Audit mockup note 15): a segmented radio group
 * named "Show", one native radio per FILTERS choice (one tab stop, the
 * arrows move between them). From md it's a row of segments; below md a
 * stacked list with 44 px rows.
 */
import * as React from 'react';
import { cn } from '@portcullis/ui';
import { FILTERS, type AuditFilter as Filter } from '../../lib/audit/model';

export interface AuditFilterProps {
  value: Filter;
  onChange: (f: Filter) => void;
}

export function AuditFilter({ value, onChange }: AuditFilterProps) {
  const name = React.useId();
  return (
    <div
      id="pd-audit-filter"
      data-on="audit-filter"
      role="radiogroup"
      aria-label="Show"
      className="flex w-full flex-col overflow-hidden rounded-lg border border-border md:inline-flex md:w-auto md:flex-row"
    >
      {FILTERS.map(([v, label]) => (
        <label
          key={v}
          className={cn(
            'relative flex min-h-11 cursor-pointer items-center border-b border-border bg-surface px-3 text-sm text-text-muted last:border-b-0',
            'md:min-h-9 md:whitespace-nowrap md:border-b-0 md:border-r md:last:border-r-0',
            'has-[:checked]:bg-accent/15 has-[:checked]:text-text',
            'has-[:focus-visible]:outline-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-inset has-[:focus-visible]:ring-focus'
          )}
        >
          <input
            type="radio"
            name={name}
            value={v}
            checked={v === value}
            onChange={() => onChange(v)}
            className="absolute h-px w-px opacity-0"
          />
          {label}
        </label>
      ))}
    </div>
  );
}
