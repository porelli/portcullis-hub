'use client';

/**
 * <ExpertTab inst>: the instance page's Expert tab (the old loadExpert):
 * the environment variables, the compose layers and the container shell,
 * read when the tab opens (no polling). The shell's services are
 * compose.yml's.
 */
import type { InstanceView } from '@portcullis/api';
import { instName } from '../../lib/apps/model';
import { useCatalog } from '../../lib/apps/queries';
import { useCompose } from '../../lib/expert/queries';
import { ComposeLayers } from './compose-layers';
import { ContainerShell } from './container-shell';
import { EnvTable } from './env-table';

export function ExpertTab({ inst }: { inst: InstanceView }) {
  const { data: catalog } = useCatalog();
  const compose = useCompose(inst.id);
  const name = instName(inst, catalog);
  return (
    <div className="space-y-4">
      <EnvTable id={inst.id} name={name} />
      <ComposeLayers id={inst.id} name={name} />
      {compose.data && <ContainerShell id={inst.id} services={compose.data.services || []} />}
    </div>
  );
}
