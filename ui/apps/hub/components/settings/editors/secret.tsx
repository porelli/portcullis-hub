'use client';

/**
 * <SecretEditor o state edit onChange>: a secret option (the old
 * secretHtml). The stored value is never shown or sent here: only "Set
 * (updated 9 Dec 2026, generated)" / "Not set", then *Replace* (*Set*
 * when not set; data-action="secret-replace") which opens a password
 * field (data-secret-input="<key>") with *Cancel*
 * (data-action="secret-undo"), *Generate* (data-action="secret-generate",
 * when the template can) and *Clear…* (data-action="secret-clear", when
 * set; it asks first). A generate or clear waits for the save, with
 * *Undo*.
 *
 * The typed value lives only in the password field (uncontrolled: React
 * never writes it into a value attribute) and in the draft's SecretEdit,
 * which onChange gets. Leaving the field (an unmount: another tab, a
 * folded section) drops it from the draft too, so the (closed) field and
 * the draft agree; a field shown again is closed and empty.
 */
import * as React from 'react';
import type { SecretView } from '@portcullis/api';
import { Button, confirm } from '@portcullis/ui';
import type { SecretEdit } from '../../../lib/settings/draft';
import { type EditorOption, labelOf, useEditorOff } from './option-field';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "9 Dec 2026" on the browser's clock; the raw value when it isn't a date. */
export function dayDate(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

/** The status line: "Set (updated 9 Dec 2026, generated)" / "Not set". */
export function secretStatus(s: SecretView | undefined): { set: boolean; detail: string } {
  if (!s || !s.set) return { set: false, detail: '' };
  return { set: true, detail: s.updated_at ? '(updated ' + dayDate(s.updated_at) + (s.generated ? ', generated' : '') + ')' : '' };
}

export interface SecretEditorProps {
  o: Pick<EditorOption, 'key' | 'label' | 'generate'>;
  /** The panel's secrets[key] (undefined: not set). */
  state: SecretView | undefined;
  /** The draft's edit (undefined: keep). */
  edit: SecretEdit | undefined;
  onChange: (edit: SecretEdit) => void;
  disabled?: boolean;
}

export function SecretEditor({ o, state, edit, onChange, disabled }: SecretEditorProps) {
  const off = useEditorOff(disabled);
  const input = React.useRef<HTMLInputElement>(null);
  const focusNext = React.useRef(false);
  const mode = edit ? edit.mode : 'keep';
  const name = labelOf(o);
  const st = secretStatus(state);

  // The latest edit and onChange, for the unmount below.
  const latest = React.useRef({ edit, onChange });
  React.useEffect(() => {
    latest.current = { edit, onChange };
  });
  React.useEffect(() => {
    const now = latest.current;
    // Shown again with a value typed before: the field is new and empty, so is the draft.
    if (now.edit && now.edit.mode === 'replace' && now.edit.value) now.onChange({ mode: 'keep' });
    return () => {
      const last = latest.current;
      if (last.edit && last.edit.mode === 'replace') last.onChange({ mode: 'keep' });
    };
  }, []);

  React.useEffect(() => {
    if (mode === 'replace' && focusNext.current && input.current) {
      focusNext.current = false;
      input.current.focus();
    }
  }, [mode]);

  const undo = (
    <Button write type="button" variant="outline" size="sm" data-action="secret-undo" data-key={o.key} disabled={off} onClick={() => onChange({ mode: 'keep' })}>
      Undo
    </Button>
  );

  return (
    <div className="flex flex-col gap-2" data-secret={o.key}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm">
          {st.set ? (
            <>
              <span aria-hidden="true" className="text-success">
                ✓{' '}
              </span>
              Set {st.detail && <span className="text-text-muted">{st.detail}</span>}
            </>
          ) : (
            'Not set'
          )}
        </span>
        {mode === 'keep' && (
          <>
            <Button
              write
              type="button"
              variant="outline"
              size="sm"
              data-action="secret-replace"
              data-key={o.key}
              disabled={off}
              onClick={() => {
                focusNext.current = true;
                onChange({ mode: 'replace', value: '' });
              }}
            >
              {st.set ? 'Replace' : 'Set'}
            </Button>
            {o.generate && (
              <Button write type="button" variant="outline" size="sm" data-action="secret-generate" data-key={o.key} disabled={off} onClick={() => onChange({ mode: 'generate' })}>
                Generate
              </Button>
            )}
            {st.set && (
              <Button
                write
                type="button"
                variant="outline"
                size="sm"
                data-action="secret-clear"
                data-key={o.key}
                disabled={off}
                className="text-danger-text"
                onClick={async () => {
                  const ok = await confirm({
                    title: 'Clear ' + name + '?',
                    body: 'The app loses this secret when you save.',
                    confirmLabel: 'Clear when I save',
                    danger: true,
                  });
                  if (ok) onChange({ mode: 'clear' });
                }}
              >
                Clear…
              </Button>
            )}
          </>
        )}
      </div>
      {mode === 'generate' && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          A new value is generated when you save. {undo}
        </div>
      )}
      {mode === 'clear' && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          Cleared when you save. {undo}
        </div>
      )}
      {mode === 'replace' && (
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={input}
            type="password"
            autoComplete="new-password"
            spellCheck={false}
            data-secret-input={o.key}
            aria-label={'New value for ' + name}
            placeholder="new value"
            disabled={off}
            onChange={(e) => onChange({ mode: 'replace', value: e.target.value })}
            className="min-w-0 flex-1 rounded border border-border bg-surface px-3 py-2 text-sm text-text placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50"
            style={{ minHeight: 'var(--pc-touch)' }}
          />
          <Button type="button" variant="outline" size="sm" data-action="secret-undo" data-key={o.key} onClick={() => onChange({ mode: 'keep' })}>
            Cancel
          </Button>
        </div>
      )}
    </div>
  );
}
