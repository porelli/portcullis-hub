'use client';

/**
 * An int option: a number (data-part="int") with the option's min, max
 * and step, and its unit after it. An emptied field is {value: null,
 * empty} (the template default); the checks are the old readEditor's.
 */
import * as React from 'react';
import { Input } from '@portcullis/ui';
import { type EditorProps, type Reading, LocalError, labelOf, useEditorOff, useEditorText } from './option-field';

const num = (x: unknown): number | undefined => (typeof x === 'number' ? x : undefined);

/** The old readEditor's int. */
export function readInt(o: Pick<EditorProps['o'], 'min' | 'max' | 'step'>, text: string): Reading {
  const raw = text.trim();
  if (raw === '') return { value: null, empty: true };
  const n = Number(raw);
  if (!Number.isInteger(n)) return { error: 'a whole number' };
  const min = num(o.min);
  const max = num(o.max);
  const step = num(o.step);
  if (min !== undefined && n < min) return { error: 'at least ' + min };
  if (max !== undefined && n > max) return { error: 'at most ' + max };
  if (step !== undefined && step > 0 && (n - (min !== undefined ? min : 0)) % step !== 0) return { error: 'in steps of ' + step };
  return { value: n };
}

const intText = (v: unknown): string => (v === null || v === undefined ? '' : String(v));

export function IntEditor({ o, value, onChange, disabled, label, placeholder, describedBy }: EditorProps) {
  const off = useEditorOff(disabled);
  const { text, err, edit, focusProps } = useEditorText(value, intText);
  const errId = React.useId();
  return (
    <span className="flex flex-wrap items-center gap-2" {...focusProps}>
      <Input
        type="number"
        data-part="int"
        min={num(o.min)}
        max={num(o.max)}
        step={num(o.step)}
        aria-label={labelOf(o, label)}
        aria-invalid={err ? true : undefined}
        aria-describedby={[describedBy, err ? errId : ''].filter(Boolean).join(' ') || undefined}
        placeholder={placeholder}
        value={text}
        disabled={off}
        onChange={(e) => {
          const r = readInt(o, e.target.value);
          edit(e.target.value, r);
          onChange(r);
        }}
        className="w-32"
      />
      {o.unit && <span className="text-sm text-text-muted">{o.unit}</span>}
      <LocalError id={errId} msg={err} />
    </span>
  );
}
