'use client';

/** An enum option: one radio per choice (data-part="enum" on the group), each with its label. */
import * as React from 'react';
import { type EditorProps, labelOf, useEditorOff } from './option-field';

export function EnumEditor({ o, value, onChange, disabled, label, describedBy }: EditorProps) {
  const off = useEditorOff(disabled);
  const name = React.useId();
  return (
    <div
      role="radiogroup"
      data-part="enum"
      aria-label={labelOf(o, label)}
      aria-describedby={describedBy}
      className="flex flex-wrap gap-x-4"
    >
      {(o.options || []).map((c) => (
        <label key={c.value} className="inline-flex items-center gap-2" style={{ minHeight: 'var(--pc-touch)' }}>
          <input
            type="radio"
            name={name}
            value={c.value}
            checked={c.value === value}
            disabled={off}
            onChange={() => onChange({ value: c.value })}
            className="h-5 w-5"
          />
          <span>{c.label || c.value}</span>
        </label>
      ))}
    </div>
  );
}
