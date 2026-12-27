'use client';

/**
 * The rule as text (the old RuleEditor textHtml / renderSuggest / insert):
 * the textarea, the suggestion chips (recomputed on input, keyup and click,
 * inserted at the caret) and the help line. The error with its underlined
 * span is the editor's (rule-editor.tsx).
 */
import * as React from 'react';
import { suggest, insert, type Suggestion } from '../../lib/rules/suggest';
import type { FieldLike } from '../../lib/rules/tree';
import { TEXTAREA } from '../../lib/classes';

export const TEXT_HELP =
  'Examples: city = "Milan" and (department = "Sales" or department = "Support") · city in ("Milan", "Turin") · manager reports-to "anna" · not department = "HR" · phone is empty';

export type RuleTextHandle = { focusAt: (index: number) => void };

export const RuleText = React.forwardRef<
  RuleTextHandle,
  {
    text: string;
    fields: readonly FieldLike[];
    usernames: readonly string[];
    invalid: boolean;
    errorId?: string;
    onText: (t: string) => void;
  }
>(function RuleText({ text, fields, usernames, invalid, errorId, onText }, ref) {
  const id = React.useId();
  const ta = React.useRef<HTMLTextAreaElement>(null);
  const [sugs, setSugs] = React.useState<Suggestion[]>([]);
  const caretAfter = React.useRef<number | null>(null);

  const recompute = () => {
    const el = ta.current;
    if (!el) return;
    setSugs(suggest(el.value.slice(0, el.selectionStart ?? el.value.length), fields, usernames));
  };

  React.useImperativeHandle(ref, () => ({
    focusAt: (i: number) => {
      const el = ta.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(i, i);
    },
  }));

  // After an insertion: the caret goes after the inserted text.
  React.useLayoutEffect(() => {
    const el = ta.current;
    if (el && caretAfter.current !== null) {
      const at = caretAfter.current;
      caretAfter.current = null;
      el.focus();
      el.setSelectionRange(at, at);
      setSugs(suggest(el.value.slice(0, at), fields, usernames));
    }
  }, [text, fields, usernames]);

  const pick = (s: Suggestion) => {
    const el = ta.current;
    const caret = el ? (el.selectionStart ?? text.length) : text.length;
    const r = insert(text, caret, s.from, s.text);
    caretAfter.current = r.caret;
    onText(r.text);
  };

  return (
    <div className="space-y-2">
      <label htmlFor={id} className="text-sm font-medium">
        Rule
      </label>
      <textarea
        ref={ta}
        id={id}
        className={`${TEXTAREA} pd-re-text font-mono`}
        data-re="text"
        rows={3}
        spellCheck={false}
        autoComplete="off"
        aria-invalid={invalid || undefined}
        aria-describedby={[id + '-h', invalid && errorId ? errorId : ''].filter(Boolean).join(' ')}
        value={text}
        onChange={(e) => {
          onText(e.target.value);
          setSugs(
            suggest(e.target.value.slice(0, e.target.selectionStart ?? e.target.value.length), fields, usernames)
          );
        }}
        onKeyUp={recompute}
        onClick={recompute}
      />
      {sugs.length ? (
        <div className="pd-re-suggest flex flex-wrap gap-2" role="group" aria-label="Suggestions">
          {sugs.map((s) => (
            <button
              key={s.label}
              type="button"
              className="min-h-[var(--pc-touch)] rounded-full border border-border bg-surface-2 px-3 font-mono text-sm"
              data-re="sug"
              data-from={s.from}
              data-text={s.text}
              onClick={() => pick(s)}
            >
              {s.label}
            </button>
          ))}
        </div>
      ) : null}
      <p id={id + '-h'} className="text-xs text-text-muted">
        {TEXT_HELP}
      </p>
    </div>
  );
});
