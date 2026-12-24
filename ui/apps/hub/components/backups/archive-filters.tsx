'use client';

/**
 * <ArchiveFilters list value onChange> (data-bk-filters; the old
 * web/backups.js filtersHtml, the Plan 4 mockup's filter bar):
 * - the instance select (data-bk-f-instance): "every instance" first, then
 *   instanceOptions (an unknown ?instance= id listed, "(deleted)" marks);
 * - a chosen instance as a removable chip, "Instance: <id> ×";
 * - "Deleted instances only" (data-bk-f-deleted);
 * - the reason chips (data-bk-f-reasons): toggle buttons in words, each
 *   data-bk-f-reason="<the API's key>" with aria-pressed.
 * Choosing or clearing the instance writes ?instance= with
 * history.replaceState, so a reload or a shared link keeps it.
 */
import * as React from 'react';
import { X } from 'lucide-react';
import type { BackupEntry } from '@portcullis/api';
import { Mono, cn } from '@portcullis/ui';
import { REASONS, instanceOptions, reasonWord, type Filters } from '../../lib/backups/model';

const CHIP =
  'inline-flex shrink-0 items-center whitespace-nowrap rounded-full border px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus';
const OFF = 'border-border bg-surface text-text hover:bg-surface-2';
const ON = 'border-accent bg-accent/15 text-text';
const TOUCH = { minHeight: 'var(--pc-touch)' };

/** ?instance=<id> (or none) in the address bar, without a navigation. */
export function writeInstanceParam(id: string) {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set('instance', id);
  else url.searchParams.delete('instance');
  window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
}

export function ArchiveFilters({
  list,
  value,
  onChange,
}: {
  list: BackupEntry[];
  value: Filters;
  onChange: (f: Filters) => void;
}) {
  const options = instanceOptions(list, value.instance);
  const setInstance = (instance: string) => {
    writeInstanceParam(instance);
    onChange({ ...value, instance });
  };
  const toggle = (r: string) => {
    const reasons = new Set(value.reasons);
    if (reasons.has(r)) reasons.delete(r);
    else reasons.add(r);
    onChange({ ...value, reasons });
  };

  return (
    <div className="space-y-2" data-bk-filters="">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <select
          data-bk-f-instance=""
          aria-label="Instance"
          value={value.instance}
          onChange={(e) => setInstance(e.target.value)}
          className="min-w-0 max-w-full rounded border border-border bg-surface px-2 text-sm"
          style={TOUCH}
        >
          <option value="">every instance</option>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        {value.instance && (
          <span
            data-bk-f-chip=""
            className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-full border border-accent bg-accent/15 pl-3 text-sm"
          >
            <span className="shrink-0">Instance:</span>{' '}
            <Mono className="truncate font-semibold" title={value.instance}>
              {value.instance}
            </Mono>
            <button
              type="button"
              aria-label="Show every instance"
              onClick={() => setInstance('')}
              className="inline-flex shrink-0 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
              style={{ minHeight: 'var(--pc-touch)', minWidth: 'var(--pc-touch)' }}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </span>
        )}
        <label className="inline-flex items-center gap-2 text-sm" style={TOUCH}>
          <input
            type="checkbox"
            data-bk-f-deleted=""
            checked={value.deleted}
            onChange={(e) => onChange({ ...value, deleted: e.target.checked })}
            className="h-5 w-5"
          />
          Deleted instances only
        </label>
      </div>
      <div role="group" aria-label="Reason" data-bk-f-reasons="" className="flex flex-wrap items-center gap-1.5">
        <span aria-hidden="true" className="mr-1 text-xs text-text-muted">
          Reason
        </span>
        {REASONS.map((r) => {
          const pressed = value.reasons.has(r);
          return (
            <button
              key={r}
              type="button"
              data-bk-f-reason={r}
              aria-pressed={pressed}
              onClick={() => toggle(r)}
              className={cn(CHIP, pressed ? ON : OFF)}
              style={TOUCH}
            >
              {reasonWord(r)}
            </button>
          );
        })}
      </div>
    </div>
  );
}
