'use client';

/**
 * <OptionField o error needs>: one option's frame, as the old
 * settings.js optionInner drew it: the wrapper data-opt="<key>", the
 * head (the label, the scope tags and the "applies: …" tag), the
 * description, "Needs …", the editor (children), the template's warnings
 * and the error slot data-err-for="<key>" (an inline role="alert").
 *
 * Also the editors' shared parts: the option shape they read (an
 * OptionView, or a records field / setup option: a ManifestOption), the
 * reading an editor reports (the old readEditor's {value} | {value: null,
 * empty} | {error}), the typed-text hook and the local error line.
 *
 * Shared with the setup form (3d): nothing here reads the draft.
 */
import * as React from 'react';
import type { OptionView } from '@portcullis/api';
import { READ_ONLY_REASON, ReadOnlyReasonScope, cn, useCanWrite } from '@portcullis/ui';
import { appliesText, scopeOf } from '../../../lib/settings/values';

/** What an editor reads of an option: an OptionView, or a records field or setup option. */
export type EditorOption = Pick<OptionView, 'key' | 'label' | 'type'> &
  Partial<Omit<OptionView, 'key' | 'label' | 'type'>>;

/**
 * An editor's reading: a canonical value (sizes in bytes, durations in
 * seconds, "unlimited"), an emptied field ({value: null, empty: true}:
 * the template default), or why the typed text is no value.
 */
export type Reading = { value: unknown; empty?: boolean; error?: undefined } | { error: string; value?: undefined };

export interface EditorProps {
  o: EditorOption;
  /** The canonical value shown (null / undefined: nothing). */
  value: unknown;
  onChange: (r: Reading) => void;
  disabled?: boolean;
  /** The inputs' accessible name (default: the option's label). */
  label?: string;
  placeholder?: string;
  describedBy?: string;
}

/** The name an option's inputs carry. */
export const labelOf = (o: Pick<EditorOption, 'key' | 'label'>, label?: string): string => label || o.label || o.key;

/** Whether an editor is inert: disabled by its caller, or while writes are refused (fails closed). */
export function useEditorOff(disabled?: boolean): boolean {
  return !useCanWrite() || !!disabled;
}

type TextState<T> = { text: T; prop: string; base: string; err: string };

const keyOf = (v: unknown): string => (v === undefined ? 'undefined' : JSON.stringify(v));

/**
 * The typed text of an editor whose text can be no value yet ("1.", "",
 * a half-typed JSON). The text follows the value given, except while the
 * admin types in it: a value that comes back from the editor's own
 * reading changes nothing, and one the caller mapped (an emptied field
 * shown as the template default) follows when the field loses the focus.
 * An invalid text stays, with its error, until it's fixed: to drop it
 * (Discard, a reload) the caller remounts the editor (a React key).
 */
export function useEditorText<T>(value: unknown, toText: (v: unknown) => T) {
  const key = keyOf(value);
  const [st, setSt] = React.useState<TextState<T>>(() => ({ text: toText(value), prop: key, base: key, err: '' }));
  const [focused, setFocused] = React.useState(false);
  let cur = st;
  if (key !== st.prop) {
    cur = key === st.base || focused ? { ...st, prop: key } : { text: toText(value), prop: key, base: key, err: '' };
    setSt(cur);
  }
  const edit = (text: T, r: Reading) => {
    setSt((s) => ({ ...s, text, base: r.error !== undefined ? s.base : keyOf(r.value), err: r.error || '' }));
  };
  const focusProps = {
    onFocus: () => setFocused(true),
    onBlur: (e: React.FocusEvent<HTMLElement>) => {
      if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
      setFocused(false);
      setSt((s) => (!s.err && s.base !== s.prop ? { text: toText(value), prop: s.prop, base: s.prop, err: '' } : s));
    },
  };
  return { text: cur.text, err: cur.err, edit, focusProps };
}

/** An editor's own error ("at least 1 GiB"), next to its inputs. */
export function LocalError({ msg, id }: { msg: string; id?: string }) {
  if (!msg) return null;
  return (
    <span id={id} role="alert" data-err-local="" className="basis-full text-xs text-danger-text">
      {msg}
    </span>
  );
}

/** The scope tags of the head, in the old order, plus records, secret and 🔒. */
export function scopeTags(o: EditorOption): string[] {
  const sc = scopeOf(o);
  const out: string[] = [];
  if (sc === 'person') out.push('per person');
  if (sc === 'group') out.push('per group');
  if (sc === 'person_entered') out.push('entered by each person');
  if (o.privileged) out.push('privileged');
  if (o.type === 'records') out.push('records');
  if (o.type === 'secret') out.push('secret');
  return out;
}

export interface OptionFieldProps {
  o: EditorOption;
  /** The refusal or problem this option shows (data-err-for), '' / undefined for none. */
  error?: string;
  /** The labels of the options this one needs (o.requires), as the panel names them. */
  needs?: string[];
  className?: string;
  children?: React.ReactNode;
}

export function OptionField({ o, error, needs, className, children }: OptionFieldProps) {
  const canWrite = useCanWrite();
  const reasonId = React.useId();
  const applies = appliesText(o);
  return (
    <div data-opt={o.key} className={cn('flex min-w-0 flex-col gap-2 py-3', className)}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-medium">{o.label || o.key}</span>
        {scopeTags(o).map((t) => (
          <span key={t} data-scope-tag="" className="rounded border border-border px-1.5 text-xs text-text-muted">
            {t}
          </span>
        ))}
        {o.fixed_after_start && (
          <span data-fixed-after-start="" className="text-xs text-text-muted">
            <span aria-hidden="true">🔒 </span>fixed after the first start
          </span>
        )}
        {applies && (
          <span data-applies="" className="text-xs text-text-muted sm:ml-auto">
            {applies}
          </span>
        )}
      </div>
      {o.description && <div className="text-sm text-text-muted">{o.description}</div>}
      {needs && needs.length > 0 && (
        <div className="text-sm text-text-muted">
          Needs{' '}
          {needs.map((n, i) => (
            <React.Fragment key={n}>
              {i > 0 && ', '}
              <em>{n}</em>
            </React.Fragment>
          ))}
          .
        </div>
      )}
      {/* The option says the reason once: its write buttons point at it. */}
      <ReadOnlyReasonScope id={reasonId}>{children}</ReadOnlyReasonScope>
      {!canWrite && (
        <div id={reasonId} data-read-only-reason="" className="text-xs text-text-muted">
          {READ_ONLY_REASON}
        </div>
      )}
      {(o.warnings || []).map((w) => (
        <div key={w} className="text-sm text-warn-text">
          <span aria-hidden="true">⚠ </span>
          {w}
        </div>
      ))}
      <div data-err-for={o.key} role="alert" hidden={!error} className="text-sm text-danger-text">
        {error || ''}
      </div>
    </div>
  );
}
