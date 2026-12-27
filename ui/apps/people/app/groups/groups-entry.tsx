'use client';

import { useDirectory, useQueryParam } from '@portcullis/ui';
import { DirectoryGate } from '../../components/org/directory-gate';
import { GroupsList } from '../../components/groups/groups-list';
import { GroupPage } from '../../components/groups/group-page';

/** /groups/: the list, or a group's page with ?name (9b's Add to group sends ?pick=). */
export function GroupsEntry() {
  const name = useQueryParam('name');
  const pick = useQueryParam('pick');
  const q = useDirectory();
  const ready = !!q.data && q.data.available;
  return (
    <section className="min-w-0 space-y-4 p-4 md:p-6">
      {/* The list's own header carries the h1 once the directory is read. */}
      {!ready && !name ? <h1 className="text-xl font-semibold">Groups</h1> : null}
      <DirectoryGate>
        {(dir) => (name ? <GroupPage key={name} name={name} dir={dir} pick={pick} /> : <GroupsList dir={dir} />)}
      </DirectoryGate>
    </section>
  );
}
