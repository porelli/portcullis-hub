'use client';

/**
 * One field, edited in its row (desktop; the old renderSetup's
 * tr[data-fieldrow]): the label, the values (list fields only), the two
 * checkboxes, Save (on only when the row differs from the server and its
 * label isn't blank) and Delete…. A refusal sits under the row.
 */
import * as React from 'react';
import { Trash2 } from 'lucide-react';
import { Button, Input, Mono } from '@portcullis/ui';
import { fieldPatch, fieldProblem, isEmptyPatch, type DirField, type FieldDraft } from '../../lib/setup/fields';
import { TEXTAREA, TOUCH } from '../../lib/classes';

export type FieldRowProps = {
  field: DirField;
  draft: FieldDraft;
  onDraft: (d: FieldDraft) => void;
  onSave: () => void;
  onDelete: () => void;
  busy: boolean;
  error?: string;
};

const CHECK = 'inline-flex items-center justify-center';

export function FieldRow({ field: f, draft, onDraft, onSave, onDelete, busy, error }: FieldRowProps) {
  const changed = !isEmptyPatch(fieldPatch(f, draft));
  const problem = fieldProblem(draft);
  const errId = `pd-fd-${f.name}-error`;
  const probId = `pd-fd-${f.name}-problem`;
  const set = (p: Partial<FieldDraft>) => onDraft({ ...draft, ...p });
  return (
    <>
      <tr data-fieldrow={f.name} className={changed ? 'bg-surface-2' : undefined}>
        <td className="px-2 py-2 align-top">
          <Mono className="text-sm [overflow-wrap:anywhere]">{f.name}</Mono>
        </td>
        <td className="px-2 py-2 align-top">
          <Input
            name="label"
            aria-label={`Label of ${f.name}`}
            value={draft.label}
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? probId : undefined}
            onChange={(e) => set({ label: e.target.value })}
            className="min-w-32"
          />
          {problem ? (
            <p id={probId} className="mt-1 text-xs text-danger-text">
              {problem}
            </p>
          ) : null}
        </td>
        <td className="px-2 py-2 align-top text-sm">{f.kind}</td>
        <td className="min-w-40 px-2 py-2 align-top">
          {f.kind === 'list' ? (
            <textarea
              name="values"
              rows={2}
              aria-label={`Values of ${f.name} (one per line)`}
              className={TEXTAREA}
              style={TOUCH}
              value={draft.values}
              onChange={(e) => set({ values: e.target.value })}
            />
          ) : (
            <span className="text-text-muted">—</span>
          )}
        </td>
        <td className="px-2 py-2 align-top text-sm">{f.multi ? 'yes' : 'no'}</td>
        <td className="px-2 py-2 align-top">
          <label className={CHECK} style={TOUCH}>
            <input
              type="checkbox"
              name="share"
              aria-label={`share ${f.name} with apps`}
              checked={draft.share_with_apps}
              onChange={(e) => set({ share_with_apps: e.target.checked })}
            />
          </label>
        </td>
        <td className="px-2 py-2 align-top">
          <label className={CHECK} style={TOUCH}>
            <input
              type="checkbox"
              name="admin_only"
              aria-label={`${f.name} is admin-only`}
              checked={draft.admin_only}
              onChange={(e) => set({ admin_only: e.target.checked })}
            />
          </label>
        </td>
        <td className="px-2 py-2 align-top">
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              write
              size="sm"
              variant={changed && !problem ? 'default' : 'outline'}
              data-act="field-save"
              data-field={f.name}
              disabled={!changed || !!problem || busy}
              aria-describedby={error ? errId : undefined}
              onClick={onSave}
              style={TOUCH}
            >
              Save
            </Button>
            <Button
              write
              size="sm"
              variant="outline"
              data-act="field-delete"
              data-field={f.name}
              className="text-danger-text"
              disabled={busy}
              onClick={onDelete}
              style={TOUCH}
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              Delete…
            </Button>
          </div>
        </td>
      </tr>
      {error ? (
        <tr>
          <td colSpan={8} className="px-2 pb-2">
            <p id={errId} role="alert" className="text-sm text-danger-text [overflow-wrap:anywhere]">
              {error}
            </p>
          </td>
        </tr>
      ) : null}
    </>
  );
}
