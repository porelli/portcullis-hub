'use client';

import { NotFound, useQueryParam } from '@portcullis/ui';
import { InstancePage } from '../../../components/instance/instance-page';

/**
 * /apps/instance/?id=<id>&tab=<tab>: the instance page (the old
 * #tab-instance / #instance-page). The instance itself is read from the
 * polled ['instances'] list (useInstances), never a cache of its own.
 */
export function Instance() {
  const id = useQueryParam('id');
  const tab = useQueryParam('tab');
  const opt = useQueryParam('opt');
  if (!id) return <NotFound what="instance" />;
  return (
    <div id="tab-instance">
      <div id="instance-page">
        <InstancePage id={id} tab={tab} opt={opt} />
      </div>
    </div>
  );
}
