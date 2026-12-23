'use client';

/**
 * <DangerZone id>: the "Delete this instance" section with its sentence and
 * the Delete instance… button (data-page-tab-go="delete", opens the delete
 * launcher).
 */
import { Button } from '@portcullis/ui';
import { Trash2 } from 'lucide-react';
import { useDeleteLauncher } from '../../apps/launchers';
import { Card } from './card';

export function DangerZone({ id }: { id: string }) {
  const del = useDeleteLauncher();

  return (
    <Card data-overview-card="danger-zone" className="border-danger-text/20">
      <h2 className="mb-3 text-lg font-semibold">Delete this instance</h2>
      <p className="mb-3 text-sm text-text-muted">
        Takes a backup first unless you choose otherwise, then removes its containers, volumes, Keycloak clients,
        settings and its own groups.
      </p>
      <Button
        variant="outline"
        size="sm"
        onClick={() => del.open(id)}
        data-page-tab-go="delete"
        className="text-danger-text hover:bg-danger-text/10"
      >
        <Trash2 className="h-4 w-4" />
        Delete instance…
      </Button>
    </Card>
  );
}
