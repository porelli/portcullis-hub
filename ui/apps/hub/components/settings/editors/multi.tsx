'use client';

/**
 * A multi_enum option: one checkbox per choice (data-part="multi",
 * value=<choice>); the value is the checked choices in the options' order
 * (the old readEditor).
 */
import * as React from 'react';
import { type EditorProps, labelOf, useEditorOff } from './option-field';

export function MultiEditor({ o, value, onChange, disabled, label, describedBy }: EditorProps) {
  const off = useEditorOff(disabled);
  const set = new Set(Array.isArray(value) ? (value as unknown[]) : []);
  const opts = o.options || [];
  return (
    <div role="group" aria-label={labelOf(o, label)} aria-describedby={describedBy} className="flex flex-wrap gap-x-4">
      {opts.map((c) => (
        <label key={c.value} className="inline-flex items-center gap-2" style={{ minHeight: 'var(--pc-touch)' }}>
          <input
            type="checkbox"
            data-part="multi"
            value={c.value}
            checked={set.has(c.value)}
            disabled={off}
            onChange={(e) => {
              const next = new Set(set);
              if (e.target.checked) next.add(c.value);
              else next.delete(c.value);
              onChange({ value: opts.filter((x) => next.has(x.value)).map((x) => x.value) });
            }}
            className="h-5 w-5"
          />
          <span>{c.label || c.value}</span>
        </label>
      ))}
    </div>
  );
}
