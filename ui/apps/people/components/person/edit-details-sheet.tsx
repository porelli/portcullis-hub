'use client';

/**
 * <EditDetailsSheet>: "Edit details of <u>" (the mockup's edit_sheet; the
 * old detailsFormHtml / saveUser). Email and display name, then each
 * directory field by kind: a person (<PickInput>), a list (a select), a
 * multi list (checkboxes), a multi text (one value per line) or text.
 * Admin-only fields are disabled for anyone else, with the note.
 *
 * Save sends only what changed: PUT /api/directory/users/{u} (email,
 * display name), then PUT …/details {attrs}; then the directory is read
 * again. A refusal stays inline: under its field when the answer names
 * one, else at the sheet's foot.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError, requestJSON } from '@portcullis/api';
import {
  Button,
  Input,
  Label,
  PD_DIALOG_CLOSE,
  PD_DIALOG_TITLE_ID,
  PickInput,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  invalidateDirectory,
  toast,
} from '@portcullis/ui';
import type { PersonField as DirectoryField, PersonUser } from '../../lib/person/viewer';

export interface EditDetailsSheetProps {
  user: PersonUser;
  fields: readonly DirectoryField[];
  viewerAdmin: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

type Values = Record<string, string[]>;

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((v, i) => v === b[i]);

function initial(user: PersonUser, fields: readonly DirectoryField[]): Values {
  const attrs = (user.attrs || {}) as Record<string, string[] | undefined>;
  const out: Values = {};
  for (const f of fields) out[f.name] = (attrs[f.name] || []).slice();
  return out;
}

export function EditDetailsSheet({ user, fields, viewerAdmin, open, onOpenChange }: EditDetailsSheetProps) {
  const qc = useQueryClient();
  const u = user.username;
  const [email, setEmail] = React.useState(user.email || '');
  const [display, setDisplay] = React.useState(user.display_name || '');
  const [vals, setVals] = React.useState<Values>(() => initial(user, fields));
  const [err, setErr] = React.useState<{ field?: string; text: string } | null>(null);
  const [busy, setBusy] = React.useState(false);

  // Each opening starts from the person as read.
  // (State adjusted while rendering, not in an effect.)
  const openKey = open ? u : null;
  const [seenKey, setSeenKey] = React.useState(openKey);
  if (openKey !== seenKey) {
    setSeenKey(openKey);
    if (open) {
      setEmail(user.email || '');
      setDisplay(user.display_name || '');
      setVals(initial(user, fields));
      setErr(null);
    }
  }

  const editable = (f: DirectoryField) => !f.admin_only || viewerAdmin;
  const orig = initial(user, fields);
  const changedAttrs: Values = {};
  for (const f of fields) {
    if (!editable(f)) continue;
    const v = (vals[f.name] || []).map((s) => s.trim()).filter(Boolean);
    if (!sameList(v, orig[f.name] || [])) changedAttrs[f.name] = v;
  }
  const basicChanged = email.trim() !== (user.email || '') || display.trim() !== (user.display_name || '');
  const count =
    (email.trim() !== (user.email || '') ? 1 : 0) +
    (display.trim() !== (user.display_name || '') ? 1 : 0) +
    Object.keys(changedAttrs).length;
  const dirty = count > 0;

  // A reload or a closed tab asks while there are unsaved changes.
  React.useEffect(() => {
    if (!open || !dirty) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [open, dirty]);

  const save = async () => {
    if (!dirty) {
      onOpenChange(false);
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const path = `/api/directory/users/${encodeURIComponent(u)}`;
      if (basicChanged) {
        // Only what changed: a person with no email can still be renamed
        // (the Hub refuses an empty email).
        const body: { email?: string; display_name?: string } = {};
        if (email.trim() !== (user.email || '')) body.email = email.trim();
        if (display.trim() !== (user.display_name || '')) body.display_name = display.trim();
        await requestJSON(path, { method: 'PUT', body });
      }
      if (Object.keys(changedAttrs).length) {
        await requestJSON(`${path}/details`, { method: 'PUT', body: { attrs: changedAttrs } });
      }
      toast.success(`Saved ${u}`);
      onOpenChange(false);
      await invalidateDirectory(qc);
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      const field = e instanceof ApiError && e.field ? e.field : undefined;
      setErr({ field, text });
      // What was saved before the refusal is read again.
      void invalidateDirectory(qc);
    } finally {
      setBusy(false);
    }
  };

  const fieldErr = (name: string) =>
    err && err.field === name ? (
      <p role="alert" id={`pu-err-${name}`} className="text-sm text-danger-text">
        {err.text}
      </p>
    ) : null;
  const knownField =
    err?.field && (err.field === 'email' || err.field === 'display_name' || fields.some((f) => f.name === err.field));

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        closeProps={PD_DIALOG_CLOSE}
        aria-describedby="pu-sub"
        className="flex w-full flex-col gap-0 overflow-y-auto p-0 max-md:inset-0 max-md:h-full max-md:w-full sm:max-w-lg"
      >
        <div className="border-b border-border p-4 pr-14">
          <SheetTitle id={PD_DIALOG_TITLE_ID}>Edit details of {u}</SheetTitle>
          <SheetDescription id="pu-sub">Email, display name and the directory’s fields</SheetDescription>
        </div>
        <form
          className="flex-1 space-y-4 p-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="space-y-1">
            <Label htmlFor="pu-email">Email</Label>
            <Input id="pu-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            {fieldErr('email')}
          </div>
          <div className="space-y-1">
            <Label htmlFor="pu-display">Display name</Label>
            <Input id="pu-display" value={display} onChange={(e) => setDisplay(e.target.value)} />
            {fieldErr('display_name')}
          </div>
          {fields.length > 0 && <h3 className="pt-2 text-sm font-semibold">Fields</h3>}
          {fields.map((f) => (
            <FieldControl
              key={f.name}
              field={f}
              value={vals[f.name] || []}
              disabled={!editable(f)}
              onChange={(v) => setVals((p) => ({ ...p, [f.name]: v }))}
              error={fieldErr(f.name)}
            />
          ))}
        </form>
        <div className="sticky bottom-0 flex flex-wrap items-center gap-2 border-t border-border bg-surface p-4">
          {err && !knownField && (
            <p role="alert" className="basis-full text-sm text-danger-text">
              {err.text}
            </p>
          )}
          <span className="mr-auto text-sm text-text-muted" aria-live="polite">
            {count === 0 ? 'No changes' : count === 1 ? '1 change' : `${count} changes`}
          </span>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" write data-act="save-user" data-user={u} onClick={() => void save()} disabled={busy}>
            Save details
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function FieldControl({
  field: f,
  value,
  disabled,
  onChange,
  error,
}: {
  field: DirectoryField;
  value: string[];
  disabled: boolean;
  onChange: (v: string[]) => void;
  error: React.ReactNode;
}) {
  const id = `pu-f-${f.name}`;
  const label = (
    <>
      {f.label || f.name}
      {f.admin_only && <span className="ml-1 text-xs font-normal text-text-muted">(admin-only)</span>}
    </>
  );
  const note = f.admin_only && disabled && (
    <p id={`${id}-note`} className="text-xs text-text-muted">
      Only admins change it. Rules of groups that grant extra rights may use it.
    </p>
  );
  if (f.kind === 'list' && f.multi) {
    const opts = (f.values || []).slice();
    for (const v of value) if (!opts.includes(v)) opts.push(v);
    return (
      <fieldset className="space-y-1" aria-describedby={note ? `${id}-note` : undefined}>
        <legend className="text-sm font-medium">{label}</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {opts.map((o) => (
            <label key={o} className="flex items-center gap-2 text-sm" style={{ minHeight: 'var(--pc-touch)' }}>
              <input
                type="checkbox"
                data-field={f.name}
                value={o}
                checked={value.includes(o)}
                disabled={disabled}
                onChange={(e) => onChange(e.target.checked ? [...value, o] : value.filter((x) => x !== o))}
              />
              {o}
            </label>
          ))}
          {!opts.length && <span className="text-sm text-text-muted">no values defined</span>}
        </div>
        {note}
        {error}
      </fieldset>
    );
  }
  let control: React.ReactNode;
  if (f.kind === 'list') {
    const opts = (f.values || []).slice();
    if (value[0] && !opts.includes(value[0])) opts.push(value[0]);
    control = (
      <select
        id={id}
        data-field={f.name}
        disabled={disabled}
        value={value[0] || ''}
        onChange={(e) => onChange(e.target.value ? [e.target.value] : [])}
        aria-describedby={note ? `${id}-note` : undefined}
        className="w-full rounded-md border border-border bg-surface px-3 text-sm"
        style={{ minHeight: 'var(--pc-touch)' }}
      >
        <option value="">—</option>
        {opts.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    );
  } else if (f.kind === 'person' && !f.multi) {
    return (
      <div className="space-y-1" data-field={f.name}>
        <PickInput
          kind="person"
          id={id}
          label={label}
          value={value[0] || ''}
          disabled={disabled}
          onChange={(v) => onChange(v ? [v] : [])}
        />
        <p className="text-xs text-text-muted">A person: pick from the directory.</p>
        {note}
        {error}
      </div>
    );
  } else if (f.multi) {
    control = (
      <textarea
        id={id}
        data-field={f.name}
        rows={2}
        placeholder="one value per line"
        disabled={disabled}
        value={value.join('\n')}
        onChange={(e) => onChange(e.target.value.split('\n'))}
        aria-describedby={note ? `${id}-note` : undefined}
        className="w-full rounded-md border border-border bg-surface px-3 py-2 text-sm"
      />
    );
  } else {
    control = (
      <Input
        id={id}
        data-field={f.name}
        disabled={disabled}
        value={value[0] || ''}
        onChange={(e) => onChange(e.target.value ? [e.target.value] : [])}
        aria-describedby={note ? `${id}-note` : undefined}
      />
    );
  }
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      {control}
      {note}
      {error}
    </div>
  );
}
