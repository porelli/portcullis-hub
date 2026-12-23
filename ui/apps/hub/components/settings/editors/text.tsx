'use client';

/**
 * Any other option (string, path, email, …): a text field
 * (data-part="text") with the option's max_len; a group option picks a
 * group (data-pick="group"). An emptied field is {value: null, empty}.
 */
import * as React from 'react';
import { Input } from '@portcullis/ui';
import { type EditorProps, type Reading, labelOf, useEditorOff, useEditorText } from './option-field';
import { Pick } from './pick';

export const readText = (s: string): Reading => (s === '' ? { value: null, empty: true } : { value: s });

const textOf = (v: unknown): string => (v === null || v === undefined ? '' : String(v));

export function TextEditor({ o, value, onChange, disabled, label, placeholder, describedBy }: EditorProps) {
  const off = useEditorOff(disabled);
  const { text, edit, focusProps } = useEditorText(value, textOf);
  const set = (t: string) => {
    const r = readText(t);
    edit(t, r);
    onChange(r);
  };
  const name = labelOf(o, label);
  const maxLength = typeof o.max_len === 'number' ? o.max_len : undefined;
  return (
    <span className="block min-w-0" {...focusProps}>
      {o.type === 'group' ? (
        <Pick
          kind="group"
          data-part="text"
          label={name}
          placeholder={placeholder || undefined}
          maxLength={maxLength}
          aria-describedby={describedBy}
          value={text}
          disabled={off}
          onChange={set}
        />
      ) : (
        <Input
          type="text"
          data-part="text"
          spellCheck={false}
          aria-label={name}
          aria-describedby={describedBy}
          placeholder={placeholder || undefined}
          maxLength={maxLength}
          value={text}
          disabled={off}
          onChange={(e) => set(e.target.value)}
        />
      )}
    </span>
  );
}
