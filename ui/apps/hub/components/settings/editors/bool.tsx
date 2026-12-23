'use client';

/** A bool option: a switch (data-part="bool") with its word, "on" / "off". */
import * as React from 'react';
import { type EditorProps, labelOf, useEditorOff } from './option-field';

export function BoolEditor({ o, value, onChange, disabled, label, describedBy }: EditorProps) {
  const off = useEditorOff(disabled);
  const on = !!value;
  return (
    <label className="inline-flex items-center gap-2" style={{ minHeight: 'var(--pc-touch)' }}>
      <input
        type="checkbox"
        role="switch"
        data-part="bool"
        aria-label={labelOf(o, label)}
        aria-describedby={describedBy}
        checked={on}
        disabled={off}
        onChange={(e) => onChange({ value: e.target.checked })}
        className="h-5 w-5"
      />
      <span>{on ? 'on' : 'off'}</span>
    </label>
  );
}
