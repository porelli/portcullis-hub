'use client';

/**
 * A list, groups or users option: one item per line (data-part="lines").
 * A groups list picks groups (data-pick="group"), a users list the app's
 * population (data-pick="person" data-pick-population); a list of ints
 * takes whole numbers (the old readEditor).
 */
import * as React from 'react';
import { cn } from '@portcullis/ui';
import { type EditorProps, type Reading, LocalError, labelOf, useEditorOff, useEditorText } from './option-field';
import { Pick } from './pick';

/** The old readEditor's lines. */
export function readLines(o: { type: string; items?: EditorProps['o']['items'] }, text: string): Reading {
  const items = text
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
  if (o.type === 'list' && o.items && o.items.type === 'int') {
    if (items.some((x) => !/^-?\d+$/.test(x))) return { error: 'whole numbers, one per line' };
    return { value: items.map(Number) };
  }
  return { value: items };
}

const linesText = (v: unknown): string => (Array.isArray(v) ? v.join('\n') : '');

const AREA =
  'w-full rounded border border-border bg-surface px-3 py-2 text-sm text-text placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50';

export function LinesEditor({ o, value, onChange, disabled, label, describedBy }: EditorProps) {
  const off = useEditorOff(disabled);
  const { text, err, edit, focusProps } = useEditorText(value, linesText);
  const errId = React.useId();
  const name = labelOf(o, label);
  const set = (t: string) => {
    const r = readLines(o, t);
    edit(t, r);
    onChange(r);
  };
  const described = [describedBy, err ? errId : ''].filter(Boolean).join(' ') || undefined;
  return (
    <span className="flex min-w-0 flex-col gap-1" {...focusProps}>
      {o.type === 'groups' || o.type === 'users' ? (
        <Pick
          kind={o.type === 'groups' ? 'group' : 'person'}
          population={o.type === 'users'}
          multi
          data-part="lines"
          placeholder="one per line"
          label={name}
          aria-invalid={err ? true : undefined}
          aria-describedby={described}
          value={text}
          disabled={off}
          onChange={set}
        />
      ) : (
        <textarea
          data-part="lines"
          rows={3}
          placeholder="one per line"
          spellCheck={false}
          aria-label={name}
          aria-invalid={err ? true : undefined}
          aria-describedby={described}
          value={text}
          disabled={off}
          onChange={(e) => set(e.target.value)}
          className={cn(AREA, err && 'border-danger')}
        />
      )}
      <LocalError id={errId} msg={err} />
    </span>
  );
}
