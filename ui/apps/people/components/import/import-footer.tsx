'use client';

/**
 * <ImportFooter> (sticky; web/directory.js renderImportFooter and
 * importApply): Apply <n> change(s), disabled with the reason beside it
 * whenever applyBlockedWhy says so (Review Focus 1: a re-check pending
 * or an issue on a ticked row), and Cancel.
 *
 * Apply with removals asks first (Plan 2's confirm, Cancel focused, a red
 * Apply and remove <n>); without, it sends at once. POST
 * /api/directory/import/apply from a plain handler (the answer's setup
 * links never enter the cache). A refusal shows inline (role="alert").
 * Cancel asks to discard (Keep reviewing focused).
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, unwrap, type ImportApplyResult } from '@portcullis/api';
import { Button, confirm, invalidateDirectory, toast } from '@portcullis/ui';
import type { ListField, ListUser } from '../../lib/list';
import { plural } from '../../lib/list';
import { applyBlockedWhy, buildApply, stats, type ImportState } from '../../lib/import';
import type { Dispatch } from './import-cells';

export type ImportFooterProps = {
  s: ImportState;
  dispatch: Dispatch;
  users: ListUser[];
  fields: ListField[];
  /** Discarded: back to the list. */
  onDiscard: () => void;
};

/** "frank, gina" (the first 10, then …). */
function names(users: string[]): string {
  return users.slice(0, 10).join(', ') + (users.length > 10 ? ', …' : '');
}

export function ImportFooter({ s, dispatch, users, fields, onDiscard }: ImportFooterProps) {
  const qc = useQueryClient();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const why = applyBlockedWhy(s, fields);
  const st = stats(s, fields);

  const send = async (rows: ReturnType<typeof buildApply>) => {
    const res = await unwrap<ImportApplyResult>(await api.POST('/api/directory/import/apply', { body: { rows } }));
    const results = res.rows || [];
    const ok = results.filter((r) => r.ok).length;
    if (ok === results.length) toast.success(`${ok} of ${results.length} rows applied`);
    dispatch({ type: 'applied', results });
    void invalidateDirectory(qc);
  };

  const apply = async () => {
    if (busy || why) return;
    setError('');
    const rows = buildApply(s, users);
    const removing = rows.filter((r) => r.remove).map((r) => r.user);
    if (removing.length) {
      await confirm({
        title: `Apply also removes ${plural(removing.length, 'person', 'people')}?`,
        body: `Apply also removes ${names(removing)} from LLDAP and Keycloak. This can’t be undone.`,
        confirmLabel: `Apply and remove ${removing.length}`,
        danger: true,
        onApprove: () => send(rows),
      });
      return;
    }
    setBusy(true);
    try {
      await send(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    const ok = await confirm({
      title: 'Discard this import review?',
      body: 'Nothing was changed.',
      cancelLabel: 'Keep reviewing',
      confirmLabel: 'Discard',
    });
    if (ok) onDiscard();
  };

  return (
    <div className="pd-imp-foot sticky bottom-0 z-10 -mx-1 mt-3 flex flex-col gap-2 border-t border-border bg-bg px-1 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          write
          type="button"
          data-act="imp-apply"
          disabled={!!why || busy}
          aria-disabled={why || busy ? true : undefined}
          onClick={() => void apply()}
        >
          Apply {plural(st.apply, 'change')}
        </Button>
        <Button type="button" variant="outline" data-act="imp-cancel" onClick={() => void cancel()}>
          Cancel
        </Button>
        <span className="text-sm text-text-muted" role="status">
          {why}
        </span>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-danger-text">
          {error}
        </p>
      ) : null}
    </div>
  );
}
