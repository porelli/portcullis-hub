'use client';

/**
 * A table option: its JSON (data-part="json"), as the old panel showed
 * it (JSON.stringify(v, null, 1)). Text that isn't JSON says where:
 * "Not valid JSON: <what> at line <l>, column <c>." — found by
 * jsonErrorAt, the same words in every browser (JSON.parse's own message
 * differs per engine, and WebKit's has no position).
 */
import * as React from 'react';
import { cn } from '@portcullis/ui';
import { type EditorProps, type Reading, LocalError, labelOf, useEditorOff, useEditorText } from './option-field';

export type JsonError = { message: string; line: number; column: number };

class Stop extends Error {
  constructor(
    readonly at: number,
    readonly what: string
  ) {
    super(what);
  }
}

/**
 * The first syntax error of s as JSON (RFC 8259), 1-based line and
 * column; null when s is JSON. Only locates: the value is JSON.parse's.
 */
export function jsonErrorAt(s: string): JsonError | null {
  let i = 0;
  const end = () => new Stop(i, 'unexpected end');
  const bad = () => new Stop(i, 'unexpected “' + s[i] + '”');
  const ws = () => {
    while (i < s.length && ' \t\n\r'.includes(s[i]!)) i++;
  };
  const lit = (w: string) => {
    for (const ch of w) {
      if (i >= s.length) throw end();
      if (s[i] !== ch) throw bad();
      i++;
    }
  };
  const digits = () => {
    if (i >= s.length) throw end();
    if (!/[0-9]/.test(s[i]!)) throw bad();
    while (i < s.length && /[0-9]/.test(s[i]!)) i++;
  };
  const number = () => {
    if (s[i] === '-') i++;
    if (i >= s.length) throw end();
    if (s[i] === '0') i++;
    else digits();
    if (s[i] === '.') {
      i++;
      digits();
    }
    if (s[i] === 'e' || s[i] === 'E') {
      i++;
      if (s[i] === '+' || s[i] === '-') i++;
      digits();
    }
  };
  const string = () => {
    i++; // the opening quote
    for (;;) {
      if (i >= s.length) throw end();
      const c = s[i]!;
      if (c === '"') {
        i++;
        return;
      }
      if (c === '\n' || c === '\r') throw new Stop(i, 'unexpected line break in a string');
      if (c < ' ') throw bad();
      if (c === '\\') {
        i++;
        if (i >= s.length) throw end();
        if (s[i] === 'u') {
          for (let k = 0; k < 4; k++) {
            i++;
            if (i >= s.length) throw end();
            if (!/[0-9a-fA-F]/.test(s[i]!)) throw bad();
          }
        } else if (!'"\\/bfnrt'.includes(s[i]!)) throw bad();
      }
      i++;
    }
  };
  const expect = (ch: string) => {
    if (i >= s.length) throw end();
    if (s[i] !== ch) throw new Stop(i, 'expected “' + ch + '”');
    i++;
  };
  const value = (): void => {
    ws();
    if (i >= s.length) throw end();
    const c = s[i]!;
    if (c === '{') {
      i++;
      ws();
      if (s[i] === '}') {
        i++;
        return;
      }
      for (;;) {
        ws();
        if (i >= s.length) throw end();
        if (s[i] !== '"') throw bad();
        string();
        ws();
        expect(':');
        value();
        ws();
        if (i >= s.length) throw end();
        if (s[i] === ',') {
          i++;
          continue;
        }
        if (s[i] === '}') {
          i++;
          return;
        }
        throw bad();
      }
    }
    if (c === '[') {
      i++;
      ws();
      if (s[i] === ']') {
        i++;
        return;
      }
      for (;;) {
        value();
        ws();
        if (i >= s.length) throw end();
        if (s[i] === ',') {
          i++;
          continue;
        }
        if (s[i] === ']') {
          i++;
          return;
        }
        throw bad();
      }
    }
    if (c === '"') return string();
    if (c === '-' || /[0-9]/.test(c)) return number();
    if (c === 't') return lit('true');
    if (c === 'f') return lit('false');
    if (c === 'n') return lit('null');
    throw bad();
  };
  try {
    value();
    ws();
    if (i < s.length) throw bad();
    return null;
  } catch (e) {
    if (!(e instanceof Stop)) throw e;
    const before = s.slice(0, e.at);
    const line = before.split('\n').length;
    return { message: e.what, line, column: e.at - before.lastIndexOf('\n') };
  }
}

/** The old readEditor's table, with the error's place. */
export function readJson(text: string): Reading {
  const raw = text.trim();
  if (raw === '') return { value: null, empty: true };
  try {
    return { value: JSON.parse(text) };
  } catch {
    const at = jsonErrorAt(text);
    return { error: at ? 'Not valid JSON: ' + at.message + ' at line ' + at.line + ', column ' + at.column + '.' : 'Not valid JSON.' };
  }
}

const jsonText = (v: unknown): string => (v === null || v === undefined ? '' : JSON.stringify(v, null, 1));

export function JsonEditor({ o, value, onChange, disabled, label, describedBy }: EditorProps) {
  const off = useEditorOff(disabled);
  const { text, err, edit, focusProps } = useEditorText(value, jsonText);
  const errId = React.useId();
  return (
    <span className="flex min-w-0 flex-col gap-1" {...focusProps}>
      <textarea
        data-part="json"
        rows={4}
        spellCheck={false}
        placeholder='[{"column": "value"}]'
        aria-label={labelOf(o, label)}
        aria-invalid={err ? true : undefined}
        aria-describedby={[describedBy, err ? errId : ''].filter(Boolean).join(' ') || undefined}
        value={text}
        disabled={off}
        onChange={(e) => {
          const r = readJson(e.target.value);
          edit(e.target.value, r);
          onChange(r);
        }}
        className={cn(
          'w-full rounded border border-border bg-surface px-3 py-2 font-mono text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50',
          err && 'border-danger'
        )}
      />
      <LocalError id={errId} msg={err} />
    </span>
  );
}
