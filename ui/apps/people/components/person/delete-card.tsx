'use client';

/**
 * <DeleteCard>: "Delete <u>", when can.delete (remove). The typed name,
 * then DELETE /api/directory/users/{u} {confirm: u}; the directory is read
 * again and the page goes back to People (/).
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { Trash2 } from 'lucide-react';
import { requestJSON } from '@portcullis/api';
import { Button, invalidateDirectory, toast, typedConfirm } from '@portcullis/ui';

export function DeleteCard({ user, viewerAdmin }: { user: string; viewerAdmin: boolean }) {
  const qc = useQueryClient();
  const router = useRouter();
  const ask = () =>
    void typedConfirm({
      expected: user,
      title: `Delete ${user}?`,
      danger: true,
      body: <p>Delete {user} from LLDAP and Keycloak. They lose every app at once. This can’t be undone.</p>,
      confirmLabel: `Delete ${user}`,
      hooks: { approve: 'act=delete-user' },
      onApprove: async () => {
        await requestJSON(`/api/directory/users/${encodeURIComponent(user)}`, {
          method: 'DELETE',
          body: { confirm: user },
        });
        toast.success(`Deleted ${user}`);
        router.replace('/');
        void invalidateDirectory(qc);
      },
    });
  return (
    <section
      id="pp-delete"
      aria-labelledby="pd-pp-delete-h"
      className="min-w-0 space-y-2 rounded-lg border border-danger bg-surface p-4"
    >
      <h2 id="pd-pp-delete-h" className="flex items-center gap-2 text-lg font-semibold text-danger-text">
        <Trash2 className="size-4" aria-hidden="true" />
        Delete {user}
      </h2>
      <p className="text-sm text-text-muted">
        {viewerAdmin
          ? `Deletes ${user} from LLDAP and Keycloak. This can’t be undone.`
          : 'You can delete people (Remove people). This can’t be undone.'}
      </p>
      <Button type="button" variant="danger" write data-act="delete-user" data-user={user} onClick={ask}>
        <Trash2 className="size-4" aria-hidden="true" />
        Delete {user}…
      </Button>
    </section>
  );
}
