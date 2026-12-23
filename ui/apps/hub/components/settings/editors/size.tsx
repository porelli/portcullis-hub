'use client';

/**
 * Size and duration options: a number (data-part="num"), its unit
 * (data-part="unit") and, for a size that allows it, "unlimited"
 * (data-part="unl"). The value is canonical: bytes or "unlimited",
 * seconds. The unit picked and the checks are the old editorHtml /
 * readEditor's, verbatim.
 */
import * as React from 'react';
import { Input } from '@portcullis/ui';
import { DUR_MULT, DUR_UNITS, SIZE_MULT, SIZE_UNITS, durSeconds, showDur, showSize, sizeBytes } from '../../../lib/settings/values';
import { type EditorProps, type Reading, LocalError, labelOf, useEditorOff, useEditorText } from './option-field';

const SELECT =
  'rounded border border-border bg-surface px-2 text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50';

type SizeText = { num: string; unit: string; unl: boolean };

/** The old editorHtml's size: the largest unit the bytes are a whole number of. */
function sizeText(v: unknown): SizeText {
  const unl = v === 'unlimited';
  const n = typeof v === 'number' ? v : null;
  let unit = 'GiB';
  if (n !== null) {
    unit = 'MiB';
    for (const u of SIZE_UNITS) if (n >= SIZE_MULT[u]! && n % SIZE_MULT[u]! === 0) unit = u;
    if (n > 0 && n % SIZE_MULT.MiB! !== 0) unit = n >= SIZE_MULT.TiB! ? 'TiB' : n >= SIZE_MULT.GiB! ? 'GiB' : 'MiB';
  }
  return { num: n === null ? '' : String(Number((n / SIZE_MULT[unit]!).toPrecision(12))), unit, unl };
}

type SizeOpts = Pick<EditorProps['o'], 'step' | 'min' | 'max'>;

/** The old readEditor's size. */
export function readSize(o: SizeOpts, t: SizeText): Reading {
  if (t.unl) return { value: 'unlimited' };
  const raw = t.num.trim();
  if (raw === '') return { error: 'enter a size' };
  const n = Number(raw);
  if (!isFinite(n) || n < 0) return { error: 'not a size' };
  const bytes = Math.round(n * SIZE_MULT[t.unit]!);
  const step = sizeBytes(o.step);
  if (typeof step === 'number' && step && bytes % step !== 0) return { error: 'must be a multiple of ' + showSize(step) };
  const min = sizeBytes(o.min);
  const max = sizeBytes(o.max);
  if (typeof min === 'number' && bytes < min) return { error: 'at least ' + showSize(min) };
  if (typeof max === 'number' && bytes > max) return { error: 'at most ' + showSize(max) };
  return { value: bytes };
}

export function SizeEditor({ o, value, onChange, disabled, label, placeholder, describedBy }: EditorProps) {
  const off = useEditorOff(disabled);
  const { text, err, edit, focusProps } = useEditorText(value, sizeText);
  const errId = React.useId();
  const set = (t: SizeText) => {
    const r = readSize(o, t);
    edit(t, r);
    onChange(r);
  };
  const step = sizeBytes(o.step);
  const stepAttr = typeof step === 'number' && step ? String(Number((step / SIZE_MULT[text.unit]!).toPrecision(12))) : 'any';
  const name = labelOf(o, label);
  return (
    <span className="flex flex-wrap items-center gap-2" {...focusProps}>
      <Input
        type="number"
        min="0"
        step={stepAttr}
        data-part="num"
        aria-label={name}
        aria-invalid={err ? true : undefined}
        aria-describedby={[describedBy, err ? errId : ''].filter(Boolean).join(' ') || undefined}
        placeholder={placeholder}
        value={text.num}
        disabled={off || text.unl}
        onChange={(e) => set({ ...text, num: e.target.value })}
        className="w-32"
      />
      <select
        data-part="unit"
        aria-label="unit"
        value={text.unit}
        disabled={off}
        onChange={(e) => set({ ...text, unit: e.target.value })}
        className={SELECT}
        style={{ minHeight: 'var(--pc-touch)' }}
      >
        {SIZE_UNITS.map((u) => (
          <option key={u} value={u}>
            {u}
          </option>
        ))}
      </select>
      {o.allow_unlimited && (
        <label className="inline-flex items-center gap-2" style={{ minHeight: 'var(--pc-touch)' }}>
          <input
            type="checkbox"
            data-part="unl"
            checked={text.unl}
            disabled={off}
            onChange={(e) => set({ ...text, unl: e.target.checked })}
            className="h-5 w-5"
          />
          unlimited
        </label>
      )}
      <LocalError id={errId} msg={err} />
    </span>
  );
}

type DurText = { num: string; unit: string };

/** The old editorHtml's duration: the largest unit the seconds are a whole number of. */
function durText(v: unknown): DurText {
  const n = typeof v === 'number' ? v : null;
  let unit = 's';
  if (n) for (const [u] of DUR_UNITS) if (n % DUR_MULT[u]! === 0) unit = u;
  return { num: n === null ? '' : String(n / DUR_MULT[unit]!), unit };
}

/** The old readEditor's duration. */
export function readDuration(o: Pick<EditorProps['o'], 'step'>, t: DurText): Reading {
  const raw = t.num.trim();
  if (raw === '') return { error: 'enter a duration' };
  const n = Number(raw);
  if (!Number.isInteger(n * DUR_MULT[t.unit]!) || n < 0) return { error: 'whole seconds only' };
  const secs = n * DUR_MULT[t.unit]!;
  const step = durSeconds(o.step);
  if (step && secs % step !== 0) return { error: 'must be a multiple of ' + showDur(step) };
  return { value: secs };
}

export function DurationEditor({ o, value, onChange, disabled, label, placeholder, describedBy }: EditorProps) {
  const off = useEditorOff(disabled);
  const { text, err, edit, focusProps } = useEditorText(value, durText);
  const errId = React.useId();
  const set = (t: DurText) => {
    const r = readDuration(o, t);
    edit(t, r);
    onChange(r);
  };
  return (
    <span className="flex flex-wrap items-center gap-2" {...focusProps}>
      <Input
        type="number"
        min="0"
        step="1"
        data-part="num"
        aria-label={labelOf(o, label)}
        aria-invalid={err ? true : undefined}
        aria-describedby={[describedBy, err ? errId : ''].filter(Boolean).join(' ') || undefined}
        placeholder={placeholder}
        value={text.num}
        disabled={off}
        onChange={(e) => set({ ...text, num: e.target.value })}
        className="w-32"
      />
      <select
        data-part="unit"
        aria-label="unit"
        value={text.unit}
        disabled={off}
        onChange={(e) => set({ ...text, unit: e.target.value })}
        className={SELECT}
        style={{ minHeight: 'var(--pc-touch)' }}
      >
        {DUR_UNITS.map(([u, l]) => (
          <option key={u} value={u}>
            {l}
          </option>
        ))}
      </select>
      <LocalError id={errId} msg={err} />
    </span>
  );
}
