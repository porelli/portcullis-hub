'use client';

/**
 * Setup's Fields card (the old renderSetup's fields table; the mockup's
 * setup_page). From md each field is edited in its row, one row at a
 * time: a row's draft lives here until it is saved, so a refetch never
 * overwrites it, and a dirty row asks before the page is left. Below md
 * each field is a card with Edit… (the same sheet as New field) and
 * Delete…. New field… sits under it.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { api, unwrap } from '@portcullis/api';
import { Button, Mono, invalidateDirectory, toast, useLeaveGuard, useMediaQuery } from '@portcullis/ui';
import { draftOf, fieldPatch, isEmptyPatch, type DirField, type FieldDraft } from '../../lib/setup/fields';
import { CARD, TOUCH } from '../../lib/classes';
import { FieldRow } from './field-row';
import { FieldSheet, type FieldSheetProps } from './field-sheet';
import { deleteField } from './delete-field';
import { refusalText } from './refusal';

function omit<T>(all: Record<string, T>, key: string): Record<string, T> {
  if (!(key in all)) return all;
  const next = { ...all };
  delete next[key];
  return next;
}

const sameDraft = (a: FieldDraft, b: FieldDraft) =>
  a.label === b.label &&
  a.values === b.values &&
  a.share_with_apps === b.share_with_apps &&
  a.admin_only === b.admin_only;

/** A dirty row's leave guard ("Leave Setup?"). */
function RowGuard({ name }: { name: string }) {
  useLeaveGuard(`field:${name}`, true, 'Setup');
  return null;
}

function FieldCard({ field: f, onEdit, onDelete }: { field: DirField; onEdit: () => void; onDelete: () => void }) {
  const flags: React.ReactNode[] = [];
  if (f.multi) flags.push('several values');
  flags.push(f.share_with_apps ? 'shared with apps' : 'not shared');
  if (f.admin_only) flags.push(<b key="ao">admin-only</b>);
  return (
    <li data-fieldrow={f.name} className="min-w-0 space-y-1 py-3">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="min-w-0 [overflow-wrap:anywhere]">
          <Mono>{f.name}</Mono> · {f.label}
        </span>
        <span className="rounded border border-border px-1.5 text-xs text-text-muted">{f.kind}</span>
      </div>
      {f.kind === 'list' && (f.values || []).length ? (
        <p className="text-sm text-text-muted [overflow-wrap:anywhere]">values: {(f.values || []).join(', ')}</p>
      ) : null}
      <p className="text-sm text-text-muted">
        {flags.map((x, i) => (
          <React.Fragment key={i}>
            {i ? ' · ' : null}
            {x}
          </React.Fragment>
        ))}
      </p>
      <div className="flex flex-wrap gap-2 pt-1">
        <Button write variant="outline" data-act="field-edit" data-field={f.name} onClick={onEdit} style={TOUCH}>
          <Pencil className="h-4 w-4" aria-hidden="true" />
          Edit…
        </Button>
        <Button
          write
          variant="outline"
          data-act="field-delete"
          data-field={f.name}
          className="text-danger-text"
          onClick={onDelete}
          style={TOUCH}
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" />
          Delete…
        </Button>
      </div>
    </li>
  );
}

export function FieldsCard({ fields }: { fields: DirField[] }) {
  const qc = useQueryClient();
  const wide = useMediaQuery('(min-width: 768px)');
  const [drafts, setDrafts] = React.useState<Record<string, FieldDraft>>({});
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState<Record<string, boolean>>({});
  const [sheet, setSheet] = React.useState<FieldSheetProps | null>(null);

  const byName = React.useMemo(() => new Map(fields.map((f) => [f.name, f])), [fields]);
  // The rows that differ from the server (a draft for a deleted field is gone with it).
  const dirty = Object.keys(drafts).filter((n) => {
    const f = byName.get(n);
    return f && !isEmptyPatch(fieldPatch(f, drafts[n]!));
  });

  const forget = (name: string) => {
    setDrafts((all) => omit(all, name));
    setErrors((all) => omit(all, name));
  };

  const save = async (f: DirField) => {
    const draft = drafts[f.name];
    if (!draft) return;
    const patch = fieldPatch(f, draft);
    if (isEmptyPatch(patch)) return;
    setBusy((b) => ({ ...b, [f.name]: true }));
    setErrors((all) => omit(all, f.name));
    try {
      await unwrap(await api.PUT('/api/directory/fields/{name}', { params: { path: { name: f.name } }, body: patch }));
      toast.success(`Field ${f.name} saved`);
      // The draft goes once the read shows the saved field (no flash of the
      // old values), unless it was edited again meanwhile.
      await invalidateDirectory(qc);
      setDrafts((all) => (all[f.name] === draft ? omit(all, f.name) : all));
    } catch (err) {
      setErrors((e) => ({ ...e, [f.name]: refusalText(err) }));
    } finally {
      setBusy((all) => omit(all, f.name));
    }
  };

  const remove = async (name: string) => {
    if (await deleteField(name, qc)) forget(name);
  };

  return (
    <section id="pd-fields" aria-labelledby="pd-fields-h" className={`${CARD} space-y-3 scroll-mt-4`}>
      {dirty.map((n) => (
        <RowGuard key={n} name={n} />
      ))}
      <h2 id="pd-fields-h" className="text-lg font-semibold">
        Fields
      </h2>
      <p className="text-sm text-text-muted">
        Fields describe people. Everyone signed in can see them; <b>admin-only</b> fields can only be changed by admins.
        The rules of groups that grant extra rights (permission groups, app admin groups such as{' '}
        <code>admin_&lt;app&gt;</code>, groups that get a privileged app value) may only use admin-only fields, unless
        the group allows any field.
      </p>
      {!fields.length ? (
        <p className="text-sm text-text-muted">No fields yet.</p>
      ) : wide ? (
        <div className="min-w-0 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-text-muted">
              <tr>
                <th scope="col" className="px-2 py-1 font-medium">
                  Name
                </th>
                <th scope="col" className="px-2 py-1 font-medium">
                  Label
                </th>
                <th scope="col" className="px-2 py-1 font-medium">
                  Kind
                </th>
                <th scope="col" className="px-2 py-1 font-medium">
                  Values
                </th>
                <th scope="col" className="px-2 py-1 font-medium">
                  Several
                </th>
                <th scope="col" className="px-2 py-1 font-medium">
                  Share with apps
                </th>
                <th scope="col" className="px-2 py-1 font-medium">
                  Admin-only
                </th>
                <th scope="col" className="px-2 py-1">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {fields.map((f) => (
                <FieldRow
                  key={f.name}
                  field={f}
                  draft={drafts[f.name] ?? draftOf(f)}
                  onDraft={(d) =>
                    // Back to the server's values: no draft (a later change on the server shows).
                    setDrafts((all) => (sameDraft(d, draftOf(f)) ? omit(all, f.name) : { ...all, [f.name]: d }))
                  }
                  onSave={() => void save(f)}
                  onDelete={() => void remove(f.name)}
                  busy={!!busy[f.name]}
                  error={errors[f.name]}
                />
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <ul className="divide-y divide-border">
          {fields.map((f) => (
            <FieldCard
              key={f.name}
              field={f}
              onEdit={() => setSheet({ mode: 'edit', field: f })}
              onDelete={() => void remove(f.name)}
            />
          ))}
        </ul>
      )}
      <div>
        <Button write data-act="field-new" onClick={() => setSheet({ mode: 'new' })} style={TOUCH}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          New field…
        </Button>
      </div>
      {sheet ? <FieldSheet {...sheet} onClose={() => setSheet(null)} /> : null}
    </section>
  );
}
