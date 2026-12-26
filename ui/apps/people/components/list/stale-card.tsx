'use client';

/**
 * <StaleCard>: "Stale Keycloak records" (administrators; web/directory.js
 * renderStale and the remove-stale prompt; mockup stale_card). Remove…
 * opens a typed confirm (the name, Cancel focused, the red "Remove the
 * copy") that sends DELETE /api/directory/keycloak-stale/<u> {confirm}; a
 * refusal shows inside the dialog.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { api, unwrap } from '@portcullis/api';
import { Button, Mono, invalidateDirectory, toast, typedConfirm } from '@portcullis/ui';
import type { StaleRecord } from '../../lib/list';

export function StaleCard({ stale }: { stale: StaleRecord[] }) {
  const qc = useQueryClient();
  if (!stale.length) return null;

  const remove = (u: string) =>
    void typedConfirm({
      expected: u,
      title: `Remove the stale Keycloak copy of ${u}?`,
      body: (
        <p>
          LLDAP no longer has <b>{u}</b>. This deletes only the Keycloak copy; nothing else changes.
        </p>
      ),
      confirmLabel: 'Remove the copy',
      danger: true,
      holdWhileBusy: true,
      onApprove: async () => {
        await unwrap(
          await api.DELETE('/api/directory/keycloak-stale/{username}', {
            params: { path: { username: u } },
            body: { confirm: u },
          })
        );
        toast.success(`Removed the Keycloak copy of ${u}`);
        void invalidateDirectory(qc);
      },
    });

  return (
    <section className="pd-stale mt-4 rounded border border-border bg-surface p-4" aria-labelledby="pd-stale-title">
      <h2 id="pd-stale-title" className="text-base font-semibold">
        Stale Keycloak records
      </h2>
      <p className="mb-3 text-sm text-text-muted">
        Keycloak copies of people LLDAP no longer has. They can’t sign in. Removing one deletes only the Keycloak copy.
      </p>
      <ul className="divide-y divide-border">
        {stale.map((r) => (
          <li key={r.username} className="flex flex-col gap-2 py-2 md:flex-row md:items-center">
            <div className="min-w-0 md:w-80">
              <Mono className="font-semibold">{r.username}</Mono>
              <div className="break-all text-xs text-text-muted">
                <Mono>{r.id}</Mono>
              </div>
            </div>
            <p className="min-w-0 flex-1 text-sm">{r.reason}</p>
            <Button
              write
              variant="outline"
              size="sm"
              className="text-danger-text"
              data-act="remove-stale"
              data-user={r.username}
              onClick={() => remove(r.username)}
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              Remove…
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
