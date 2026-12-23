'use client';

/**
 * <HoldCard inst> (data-dbup-hold, data-dbup-hold-id = the instance id):
 * a database upgrade's rollback failed, so the instance is held. *Release
 * the hold* (data-dbup-release) asks for the id in the typed confirm,
 * then POSTs {confirm}; a refusal stays in the dialog. The old UI's typed
 * field (web/dbupgrade.js's input[data-dbup-hold-id]) is typedConfirm's
 * #cf-typed now, so data-dbup-hold-id marks the card, not an input.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { InstanceView } from '@portcullis/api';
import { Button, Mono, toast, typedConfirm } from '@portcullis/ui';
import { releaseDBHold } from '../../lib/database/queries';

const AFTER = 'Only once the data is right again (a backup restored): the instance can then start.';

export function HoldCard({ inst }: { inst: InstanceView }) {
  const queryClient = useQueryClient();
  const id = inst.id;

  const release = () => {
    void typedConfirm({
      title: 'Release the hold',
      expected: id,
      body: (
        <>
          <p>
            Release the database hold of <Mono>{id}</Mono>?
          </p>
          <p>{AFTER}</p>
        </>
      ),
      confirmLabel: 'Release the hold',
      danger: true,
      onApprove: async () => {
        await releaseDBHold(id, id);
        toast.success(`Hold of ${id} released`);
        void queryClient.invalidateQueries({ queryKey: ['instances'] });
      },
    });
  };

  return (
    <div
      data-dbup-hold=""
      data-dbup-hold-id={id}
      className="space-y-2 rounded-lg border border-danger bg-surface p-4 text-sm"
    >
      <p className="font-medium text-danger-text">The last upgrade failed and was rolled back: the instance is held</p>
      <p className="text-text-muted">{AFTER}</p>
      <Button write variant="outline" size="sm" data-dbup-release="" onClick={release}>
        Release the hold
      </Button>
    </div>
  );
}
