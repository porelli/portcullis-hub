'use client';

/**
 * The New field sheet (was the inline form[data-form="new-field"]; the
 * mockup's new_field_sheet) and, with mode="edit", a field's Edit sheet on
 * a phone. Full screen below md. New sends the old createField body
 * (POST /api/directory/fields; values only for a list) and toasts "Field
 * <name> added"; Edit sends only what changed (fieldPatch) and toasts
 * "Field <name> saved". A refusal naming an input sits under it, any other
 * at the top; both are alerts, and the sheet stays open.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, unwrap, ApiError } from '@portcullis/api';
import {
  Button,
  Input,
  Label,
  PD_DIALOG_CLOSE,
  PD_DIALOG_TITLE_ID,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  cn,
  invalidateDirectory,
  toast,
  useMediaQuery,
} from '@portcullis/ui';
import {
  KINDS,
  NEW_FIELD,
  createBody,
  draftOf,
  fieldPatch,
  fieldProblem,
  isEmptyPatch,
  kindWords,
  type DirField,
  type FieldDraft,
  type FieldKind,
  type NewField,
} from '../../lib/setup/fields';
import { SELECT, TEXTAREA, TOUCH } from '../../lib/classes';
import { refusalText } from './refusal';

export type FieldSheetProps = { mode: 'new' } | { mode: 'edit'; field: DirField };

/** The inputs a refusal's `field` can name. */
const INPUTS = ['name', 'label', 'kind', 'values'] as const;
type InputName = (typeof INPUTS)[number];

type Refusal = { input: InputName | null; text: string };

function refusalOf(err: unknown): Refusal {
  const field = err instanceof ApiError ? err.field : undefined;
  const input = (INPUTS as readonly string[]).includes(field || '') ? (field as InputName) : null;
  return { input, text: refusalText(err) };
}

function Check({
  name,
  label,
  help,
  checked,
  disabled,
  onChange,
}: {
  name: string;
  label: string;
  help: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  const id = `nf-${name}`;
  return (
    <div className="flex items-start gap-3">
      <input
        id={id}
        type="checkbox"
        name={name}
        className="mt-3.5"
        checked={checked}
        disabled={disabled}
        aria-describedby={`${id}-help`}
        onChange={(e) => onChange(e.target.checked)}
      />
      <div className="min-w-0">
        <label htmlFor={id} className="flex items-center text-sm font-medium" style={TOUCH}>
          {label}
        </label>
        <p id={`${id}-help`} className="-mt-2 text-xs text-text-muted">
          {help}
        </p>
      </div>
    </div>
  );
}

export function FieldSheet({ onClose, ...props }: FieldSheetProps & { onClose: () => void }) {
  const qc = useQueryClient();
  const wide = useMediaQuery('(min-width: 768px)');
  const edit = props.mode === 'edit' ? props.field : null;
  const [form, setForm] = React.useState<NewField>(() =>
    edit
      ? {
          ...NEW_FIELD,
          name: edit.name,
          kind: (edit.kind as FieldKind) || 'text',
          multi: !!edit.multi,
          ...draftOf(edit),
        }
      : NEW_FIELD
  );
  const [busy, setBusy] = React.useState(false);
  const [refusal, setRefusal] = React.useState<Refusal | null>(null);
  const set = (p: Partial<NewField>) => setForm((f) => ({ ...f, ...p }));

  const draft: FieldDraft = {
    label: form.label,
    values: form.values,
    share_with_apps: form.share_with_apps,
    admin_only: form.admin_only,
  };
  const patch = edit ? fieldPatch(edit, draft) : null;
  const problem = edit ? fieldProblem(draft) : '';
  const kind = edit ? edit.kind : form.kind;
  const canSubmit = !busy && (!edit || (!isEmptyPatch(patch!) && !problem));

  const submit = async () => {
    if (!canSubmit) return;
    setBusy(true);
    setRefusal(null);
    try {
      if (edit) {
        await unwrap(
          await api.PUT('/api/directory/fields/{name}', { params: { path: { name: edit.name } }, body: patch })
        );
        toast.success(`Field ${edit.name} saved`);
      } else {
        const body = createBody(form);
        await unwrap(await api.POST('/api/directory/fields', { body }));
        toast.success(`Field ${body.name} added`);
      }
      await invalidateDirectory(qc);
      onClose();
    } catch (err) {
      setRefusal(refusalOf(err));
      setBusy(false);
    }
  };

  const under = (input: InputName) =>
    refusal?.input === input ? (
      <p id={`nf-${input}-error`} role="alert" className="text-sm text-danger-text [overflow-wrap:anywhere]">
        {refusal.text}
      </p>
    ) : null;
  const described = (input: InputName, ...more: string[]) =>
    [...more, refusal?.input === input ? `nf-${input}-error` : ''].filter(Boolean).join(' ') || undefined;

  const title = edit ? `Edit ${edit.name}` : 'New field';
  return (
    <Sheet
      open
      onOpenChange={(o) => {
        if (!o && !busy) onClose();
      }}
    >
      <SheetContent
        side={wide ? 'right' : 'bottom'}
        closeProps={PD_DIALOG_CLOSE}
        className={cn('flex flex-col gap-4 overflow-y-auto', wide ? 'w-full! sm:max-w-[560px]!' : 'h-dvh max-h-dvh')}
      >
        <SheetHeader className="pr-10 text-left">
          <SheetTitle id={PD_DIALOG_TITLE_ID} className="[overflow-wrap:anywhere]">
            {title}
          </SheetTitle>
          <SheetDescription>Describes people; everyone signed in can see it</SheetDescription>
        </SheetHeader>
        <form
          data-form="new-field"
          noValidate
          className="flex min-w-0 flex-1 flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          {refusal && refusal.input === null ? (
            <p role="alert" className="text-sm text-danger-text [overflow-wrap:anywhere]">
              {refusal.text}
            </p>
          ) : null}
          <div className="space-y-1">
            <Label htmlFor="nf-name">Name</Label>
            <Input
              id="nf-name"
              name="name"
              autoComplete="off"
              spellCheck={false}
              placeholder="lowercase, e.g. city"
              className="font-mono"
              value={form.name}
              readOnly={!!edit}
              aria-invalid={refusal?.input === 'name' ? true : undefined}
              aria-describedby={described('name', 'nf-name-help')}
              onChange={(e) => set({ name: e.target.value })}
            />
            <p id="nf-name-help" className="text-xs text-text-muted">
              Lowercase letters, digits and _. It can’t change later.
            </p>
            {under('name')}
          </div>
          <div className="space-y-1">
            <Label htmlFor="nf-label">Label</Label>
            <Input
              id="nf-label"
              name="label"
              placeholder="City"
              value={form.label}
              aria-invalid={refusal?.input === 'label' || problem ? true : undefined}
              aria-describedby={described('label', problem ? 'nf-label-problem' : '')}
              onChange={(e) => set({ label: e.target.value })}
            />
            {problem ? (
              <p id="nf-label-problem" className="text-xs text-danger-text">
                {problem}
              </p>
            ) : null}
            {under('label')}
          </div>
          <div className="space-y-1">
            <Label htmlFor="nf-kind">Kind</Label>
            {edit ? (
              <Input id="nf-kind" name="kind" readOnly value={kindWords(edit.kind)} />
            ) : (
              <select
                id="nf-kind"
                name="kind"
                className={cn(SELECT, 'w-full')}
                style={TOUCH}
                value={form.kind}
                aria-describedby={described('kind')}
                onChange={(e) => {
                  const k = e.target.value as FieldKind;
                  set(k === 'person' ? { kind: k, multi: false } : { kind: k });
                }}
              >
                {KINDS.map((k) => (
                  <option key={k.value} value={k.value}>
                    {k.label}
                  </option>
                ))}
              </select>
            )}
            {under('kind')}
          </div>
          {kind === 'list' ? (
            <div className="space-y-1">
              <Label htmlFor="nf-values">Values</Label>
              <textarea
                id="nf-values"
                name="values"
                rows={4}
                className={TEXTAREA}
                value={form.values}
                aria-describedby={described('values', 'nf-values-help')}
                onChange={(e) => set({ values: e.target.value })}
              />
              <p id="nf-values-help" className="text-xs text-text-muted">
                One per line.
              </p>
              {under('values')}
            </div>
          ) : null}
          <div className="space-y-1">
            <Check
              name="multi"
              label="Several values"
              help={kind === 'person' ? 'Not for a person field.' : 'A person can have more than one.'}
              checked={kind === 'person' ? false : form.multi}
              disabled={kind === 'person' || !!edit}
              onChange={(v) => set({ multi: v })}
            />
            <Check
              name="share"
              label="Share with apps"
              help="Apps see it in the person’s profile."
              checked={form.share_with_apps}
              onChange={(v) => set({ share_with_apps: v })}
            />
            <Check
              name="admin_only"
              label="Admin-only"
              help="Only admins change it; rules of groups with extra rights may use it."
              checked={form.admin_only}
              onChange={(v) => set({ admin_only: v })}
            />
          </div>
          <div className="mt-auto flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={busy} style={TOUCH}>
              Cancel
            </Button>
            <Button write type="submit" disabled={!canSubmit} style={TOUCH}>
              {edit ? 'Save' : 'Add field'}
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
