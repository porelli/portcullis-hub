/**
 * The Setup page's field model (the old directory.js saveField and
 * createField): a row's draft, the patch that carries only what changed,
 * and the one problem the page checks itself (a blank label).
 */
import type { components } from '@portcullis/api';

export type DirField = components['schemas']['DirectoryField'];

export type FieldKind = 'text' | 'list' | 'person';

/** The kinds a new field can have, with the old select's words. */
export const KINDS: readonly { value: FieldKind; label: string }[] = [
  { value: 'text', label: 'free text' },
  { value: 'list', label: 'list (values you maintain)' },
  { value: 'person', label: 'person (e.g. manager)' },
];

/** The kind's words ("list (values you maintain)"); an unknown kind is itself. */
export function kindWords(kind: string): string {
  return KINDS.find((k) => k.value === kind)?.label ?? kind;
}

/** A row's (or the Edit sheet's) editable parts; values is the textarea's text, one value per line. */
export type FieldDraft = { label: string; values: string; share_with_apps: boolean; admin_only: boolean };

export type FieldPatch = Partial<{ label: string; values: string[]; share_with_apps: boolean; admin_only: boolean }>;

export function draftOf(f: DirField): FieldDraft {
  return {
    label: f.label,
    values: (f.values || []).join('\n'),
    share_with_apps: !!f.share_with_apps,
    admin_only: !!f.admin_only,
  };
}

/** The textarea's values: trimmed, blanks dropped, in order. */
export function splitValues(text: string): string[] {
  return text
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
}

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((v, i) => v === b[i]);

/** Only the keys d changes on f (the old saveField): values only for a list field, compared in order. */
export function fieldPatch(f: DirField, d: FieldDraft): FieldPatch {
  const patch: FieldPatch = {};
  const label = d.label.trim();
  if (label !== f.label) patch.label = label;
  if (f.kind === 'list') {
    const vals = splitValues(d.values);
    if (!sameList(vals, f.values || [])) patch.values = vals;
  }
  if (d.share_with_apps !== !!f.share_with_apps) patch.share_with_apps = d.share_with_apps;
  if (d.admin_only !== !!f.admin_only) patch.admin_only = d.admin_only;
  return patch;
}

export const isEmptyPatch = (p: FieldPatch) => Object.keys(p).length === 0;

/** What keeps Save off besides "nothing changed": '' when none. */
export function fieldProblem(d: FieldDraft): string {
  return d.label.trim() === '' ? 'A label is needed.' : '';
}

/** A new field's form (the old new-field form). */
export type NewField = {
  name: string;
  label: string;
  kind: FieldKind;
  values: string;
  multi: boolean;
  share_with_apps: boolean;
  admin_only: boolean;
};

export const NEW_FIELD: NewField = {
  name: '',
  label: '',
  kind: 'text',
  values: '',
  multi: false,
  share_with_apps: true,
  admin_only: false,
};

/** The old createField body: values only for a list; a person field is never multi. */
export function createBody(n: NewField): {
  name: string;
  label: string;
  kind: FieldKind;
  multi: boolean;
  share_with_apps: boolean;
  admin_only: boolean;
  values?: string[];
} {
  const body = {
    name: n.name.trim(),
    label: n.label.trim(),
    kind: n.kind,
    multi: n.kind === 'person' ? false : n.multi,
    share_with_apps: n.share_with_apps,
    admin_only: n.admin_only,
  };
  return n.kind === 'list' ? { ...body, values: splitValues(n.values) } : body;
}
