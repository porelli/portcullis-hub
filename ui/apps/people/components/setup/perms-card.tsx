'use client';

/**
 * Setup's Permissions card (the old renderSetup's permission rows and
 * perm-save): one row per delegated permission, in the old order, with the
 * group it goes to. A grant to a group that is no longer eligible stays
 * shown, "(not eligible)". Save is on only when the select differs; it
 * sends PUT /api/directory/permissions/<id> {group} and toasts
 * "Permission saved". A refusal sits under its row. Below md the rows are
 * cards with a full-width select.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, unwrap } from '@portcullis/api';
import { Button, cn, invalidateDirectory, toast, useMediaQuery } from '@portcullis/ui';
import { PERMS, permOptions } from '../../lib/setup/perms';
import { CARD, SELECT, TOUCH } from '../../lib/classes';
import { refusalText } from './refusal';

type GroupLike = { name: string; builtin?: boolean; admin?: boolean; rule?: unknown };

export function PermsCard({
  groups,
  permissions,
}: {
  groups: readonly GroupLike[];
  permissions: Readonly<Record<string, string>>;
}) {
  const qc = useQueryClient();
  const wide = useMediaQuery('(min-width: 768px)');
  const [picked, setPicked] = React.useState<Record<string, string>>({});
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState<string | null>(null);

  const save = async (perm: string, group: string) => {
    setBusy(perm);
    setErrors((e) => ({ ...e, [perm]: '' }));
    try {
      await unwrap(await api.PUT('/api/directory/permissions/{perm}', { params: { path: { perm } }, body: { group } }));
      toast.success('Permission saved');
      await invalidateDirectory(qc);
      setPicked((p) => {
        if (p[perm] !== group) return p;
        const next = { ...p };
        delete next[perm];
        return next;
      });
    } catch (err) {
      setErrors((e) => ({ ...e, [perm]: refusalText(err) }));
    } finally {
      setBusy(null);
    }
  };

  const rows = PERMS.map((p) => {
    const current = permissions[p.id] || '';
    const value = picked[p.id] ?? current;
    const options = permOptions(groups, current);
    const id = `pd-perm-${p.id}`;
    const error = errors[p.id];
    const select = (
      <select
        id={id}
        data-perm={p.id}
        className={cn(SELECT, wide ? 'w-full max-w-72' : 'w-full')}
        style={TOUCH}
        value={value}
        aria-describedby={`${id}-what${error ? ` ${id}-error` : ''}`}
        onChange={(e) => setPicked((all) => ({ ...all, [p.id]: e.target.value }))}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    );
    const saveBtn = (
      <Button
        write
        variant={value !== current ? 'default' : 'outline'}
        size="sm"
        data-act="perm-save"
        data-perm={p.id}
        disabled={value === current || busy !== null}
        onClick={() => void save(p.id, value)}
        style={TOUCH}
      >
        Save
      </Button>
    );
    const label = (
      <>
        <label htmlFor={id} className="font-semibold">
          {p.label}
        </label>
        <p id={`${id}-what`} className="text-sm text-text-muted">
          {p.what}
        </p>
      </>
    );
    const alert = error ? (
      <p id={`${id}-error`} role="alert" className="text-sm text-danger-text [overflow-wrap:anywhere]">
        {error}
      </p>
    ) : null;
    return { p, label, select, saveBtn, alert };
  });

  return (
    <section id="pd-perms" aria-labelledby="pd-perms-h" className={`${CARD} space-y-3 scroll-mt-4`}>
      <h2 id="pd-perms-h" className="text-lg font-semibold">
        Permissions
      </h2>
      <p className="text-sm text-text-muted">
        Each permission goes to the members of one group (manual or rule-based). Delegates never act on themselves,
        administrators or members of a permission group. Everything else stays admins only.
      </p>
      {wide ? (
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-text-muted">
            <tr>
              <th scope="col" className="px-2 py-1 font-medium">
                Permission
              </th>
              <th scope="col" className="px-2 py-1 font-medium">
                Granted to
              </th>
              <th scope="col" className="px-2 py-1">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((r) => (
              <tr key={r.p.id}>
                <td className="px-2 py-2 align-top">{r.label}</td>
                <td className="px-2 py-2 align-top">
                  {r.select}
                  {r.alert}
                </td>
                <td className="px-2 py-2 text-right align-top">{r.saveBtn}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <ul className="divide-y divide-border">
          {rows.map((r) => (
            <li key={r.p.id} className="min-w-0 space-y-2 py-3">
              <div>{r.label}</div>
              {r.select}
              {r.alert}
              <div>{r.saveBtn}</div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
