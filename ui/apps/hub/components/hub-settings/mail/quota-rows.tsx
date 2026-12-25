'use client';

/**
 * <QuotaRows rows defaultGib onChange onDefaultChange errors bounds
 * labelledBy groupNames? disabled?>: the mailbox size per group as per-row
 * records (3c's records look: ✕, Add …, Undo), replacing the old
 * "group = GiB" textarea. Ruling 2: the rows are an UNORDERED list (the
 * largest size a person matches wins), so there is no rank, grip or
 * reorder control.
 *
 * - <ul id="mail-quotas" data-mail-quotas aria-labelledby>: one
 *   <li data-row data-id> per row in the order given (the server's): the
 *   Group input (data-mail-quota-group; an <Input list> over the
 *   directory's group names when they are loaded), the size in GiB
 *   (data-mail-quota-gib) and ✕ ("Remove").
 * - A removed row shows "Removed when you save: <group>." with Undo in its
 *   place until the next edit; Undo puts it back where it was, its id kept.
 * - The fixed last row "Everyone else" with the default size
 *   (data-mail-quota-default).
 * - Add a group (data-mail-quota-add): a new row (newQuotaRow, no id), its
 *   group focused; disabled at bounds.quota_rows.max, with MAX_TEXT.
 * - errors: validateSettings' keys (quotaField(row, 'group' | 'bytes'),
 *   quota_default_bytes, quotas) and the Hub's refusals at the same keys;
 *   each shows under its row (role="alert"), its input aria-invalid.
 */
import * as React from 'react';
import { Plus, X } from 'lucide-react';
import type { MailBounds } from '@portcullis/api';
import { Button, Input } from '@portcullis/ui';
import { GiB } from '../../../lib/hub-settings/mail/model';
import { newQuotaRow, quotaField, type QuotaDraft } from '../../../lib/hub-settings/mail/body';

export const MAX_TEXT = (max: number) => `At most ${max} groups.`;

export interface QuotaRowsProps {
  rows: QuotaDraft[];
  /** Everyone else's size in GiB, as typed. */
  defaultGib: string;
  onChange: (rows: QuotaDraft[]) => void;
  onDefaultChange: (gib: string) => void;
  /** Messages by field name (validateSettings' keys and the Hub's). */
  errors: Record<string, string>;
  bounds: Pick<MailBounds, 'quota_rows' | 'quota_bytes'>;
  /** The id of the list's label. */
  labelledBy: string;
  /** The directory's group names, when loaded (the Group inputs' datalist). */
  groupNames?: readonly string[];
  disabled?: boolean;
}

interface Removed {
  row: QuotaDraft;
  at: number;
}

const ACT = 'min-w-[var(--pc-touch)]';

function FieldError({ id, text }: { id: string; text?: string }) {
  if (!text) return null;
  return (
    <p id={id} role="alert" className="text-sm text-danger-text">
      {text}
    </p>
  );
}

export function QuotaRows({
  rows,
  defaultGib,
  onChange,
  onDefaultChange,
  errors,
  bounds,
  labelledBy,
  groupNames,
  disabled = false,
}: QuotaRowsProps) {
  const base = React.useId().replace(/:/g, '');
  const listId = base + '-groups';
  const root = React.useRef<HTMLDivElement>(null);
  const focusKey = React.useRef<string | null>(null);
  const [removed, setRemoved] = React.useState<Removed | null>(null);
  // The rows this list last handed out: rows from anywhere else (a discard, a refetch) end the Undo.
  const [mine, setMine] = React.useState<QuotaDraft[] | null>(null);
  if (removed && rows !== mine) setRemoved(null);

  React.useEffect(() => {
    const k = focusKey.current;
    if (!k || !root.current) return;
    focusKey.current = null;
    root.current.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(k)}"] [data-mail-quota-group]`)?.focus();
  });

  const emit = (next: QuotaDraft[], keep: Removed | null = null) => {
    setMine(next);
    setRemoved(keep);
    onChange(next);
  };
  const edit = (key: string, patch: Partial<QuotaDraft>) =>
    emit(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const remove = (i: number) => emit([...rows.slice(0, i), ...rows.slice(i + 1)], { row: rows[i]!, at: i });
  const undo = () => {
    if (!removed) return;
    const next = [...rows];
    next.splice(Math.min(removed.at, next.length), 0, removed.row);
    emit(next);
  };
  const max = bounds.quota_rows.max;
  const full = rows.length >= max;
  const add = () => {
    if (full) return;
    const r = newQuotaRow(rows);
    focusKey.current = r.key;
    emit([...rows, r]);
  };
  const minGib = Math.max(1, Math.round(bounds.quota_bytes.min / GiB));
  const maxGib = Math.round(bounds.quota_bytes.max / GiB);
  const names = groupNames && groupNames.length ? groupNames : null;

  const items: React.ReactNode[] = rows.map((r, i) => {
    const gField = quotaField(r, 'group');
    const bField = quotaField(r, 'bytes');
    const gErr = errors[gField];
    const bErr = errors[bField];
    const gErrId = `${base}-${i}-g`;
    const bErrId = `${base}-${i}-b`;
    return (
      <li
        key={r.key}
        data-row=""
        data-row-key={r.key}
        {...(r.id ? { 'data-id': r.id } : {})}
        className="space-y-1 rounded border border-border bg-surface px-2 py-2"
      >
        <div className="flex flex-wrap items-center gap-2">
          <Input
            data-mail-quota-group=""
            aria-label="Group"
            list={names ? listId : undefined}
            value={r.group}
            disabled={disabled}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={gErr ? true : undefined}
            aria-errormessage={gErr ? gErrId : undefined}
            onChange={(e) => edit(r.key, { group: e.target.value })}
            className="min-w-0 flex-1 basis-40 font-mono"
          />
          <span className="inline-flex items-center gap-1.5">
            <Input
              data-mail-quota-gib=""
              aria-label="Size in GiB"
              type="number"
              inputMode="decimal"
              min={minGib}
              max={maxGib}
              value={r.gib}
              disabled={disabled}
              aria-invalid={bErr ? true : undefined}
              aria-errormessage={bErr ? bErrId : undefined}
              onChange={(e) => edit(r.key, { gib: e.target.value })}
              className="w-24"
            />
            <span className="text-sm text-text-muted" aria-hidden="true">
              GiB
            </span>
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="Remove"
            data-action="quota-remove"
            disabled={disabled}
            onClick={() => remove(i)}
            className={ACT}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
        <FieldError id={gErrId} text={gErr} />
        <FieldError id={bErrId} text={bErr} />
      </li>
    );
  });
  if (removed) {
    items.splice(
      Math.min(removed.at, items.length),
      0,
      <li
        key={'removed:' + removed.row.key}
        data-row=""
        data-row-removed={removed.row.id || removed.row.key}
        className="flex flex-wrap items-center gap-2 rounded border border-border bg-surface-2 px-3 py-2 text-sm"
      >
        <span className="min-w-0 flex-1 break-words">
          Removed when you save: <b className="font-mono line-through">{removed.row.group || '(no group)'}</b>.
        </span>
        <Button type="button" variant="outline" size="sm" data-action="quota-undo" disabled={disabled} onClick={undo}>
          Undo
        </Button>
      </li>
    );
  }

  const defErr = errors.quota_default_bytes;
  const defErrId = `${base}-def`;
  return (
    <div ref={root} className="space-y-2">
      <ul id="mail-quotas" data-mail-quotas="" aria-labelledby={labelledBy} className="flex flex-col gap-2">
        {items}
        <li data-mail-quota-default="" className="space-y-1 rounded border border-dashed border-border px-2 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1 basis-40 text-sm font-medium">Everyone else</span>
            <span className="inline-flex items-center gap-1.5">
              <Input
                aria-label="Everyone else, in GiB"
                type="number"
                inputMode="decimal"
                min={minGib}
                max={maxGib}
                value={defaultGib}
                disabled={disabled}
                aria-invalid={defErr ? true : undefined}
                aria-errormessage={defErr ? defErrId : undefined}
                onChange={(e) => {
                  setRemoved(null);
                  onDefaultChange(e.target.value);
                }}
                className="w-24"
              />
              <span className="text-sm text-text-muted" aria-hidden="true">
                GiB
              </span>
            </span>
            {/* Lines the default up with the rows' ✕. */}
            <span className={ACT} aria-hidden="true" />
          </div>
          <FieldError id={defErrId} text={defErr} />
        </li>
      </ul>
      {names ? (
        <datalist id={listId}>
          {names.map((n) => (
            <option key={n} value={n} />
          ))}
        </datalist>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Button
          write
          type="button"
          variant="outline"
          size="sm"
          data-mail-quota-add=""
          disabled={full || disabled}
          onClick={add}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add a group
        </Button>
        {full && !errors.quotas ? <span className="text-sm text-text-muted">{MAX_TEXT(max)}</span> : null}
      </div>
      {/* Over the bound (validateSettings' "quotas"): said as an alert. */}
      <FieldError id={`${base}-n`} text={errors.quotas} />
    </div>
  );
}
