'use client';

/**
 * <DangerZone id>: the Overview's last card, "Delete this instance", with
 * the mockup's sentence and Delete instance… (data-page-tab-go="delete",
 * red): it opens the delete dialog (useDeleteLauncher), as the header's ⋯
 * item and the old #apps/<id>/delete link do.
 */
import { Trash2 } from 'lucide-react';
import { Button } from '@portcullis/ui';
import { useDeleteLauncher } from '../../apps/launchers';
import { OverviewCard } from './card';

export function DangerZone({ id }: { id: string }) {
  const del = useDeleteLauncher();
  return (
    <OverviewCard title="Delete this instance" data-overview-card="danger-zone" className="border-danger/50">
      <p className="mb-3 text-sm text-text-muted">
        Takes a backup first unless you choose otherwise, then removes its containers, volumes, Keycloak clients, settings
        and its own groups.
      </p>
      <Button
        write
        variant="outline"
        size="sm"
        data-page-tab-go="delete"
        className="text-danger-text"
        onClick={() => del.open(id)}
      >
        <Trash2 className="h-4 w-4" aria-hidden="true" />
        Delete instance…
      </Button>
    </OverviewCard>
  );
}
