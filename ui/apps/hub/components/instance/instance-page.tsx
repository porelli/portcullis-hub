'use client';

/**
 * <InstancePage id tab>: /apps/instance/?id=<id>&tab=<tab> (the old
 * openInstancePage): the header, the page flash, the notices, the tab
 * strip and the active tab. The instance is read from the polled
 * ['instances'] list, so one deleted elsewhere turns into the missing
 * page at the next poll. `?tab=delete` opens the delete dialog over
 * Overview; an unknown tab shows Overview with an inline note.
 */
import * as React from 'react';
import type { InstanceView } from '@portcullis/api';
import { EmptyState, Mono, Skeleton } from '@portcullis/ui';
import { useCatalog, useInstances, useRuntime } from '../../lib/apps/queries';
import { useLastOp } from '../../lib/instance/queries';
import { instanceTabs, resolveTab, type TabKey } from '../../lib/instance/tabs';
import { InstanceUpdatesCard } from '../updates/instance-updates-card';
import { useDeleteLauncher } from '../apps/launchers';
import { InstanceHeader } from './instance-header';
import { InstanceNotices } from './instance-notices';
import { MissingPage } from './missing-page';
import { PageFlashNotice, usePageFlashFor } from './page-flash';
import { TabBar, TabPanel } from './tab-bar';
import { OverviewTab } from './overview/overview-tab';
import { GroupsTab } from './groups-tab';
import { AccessTab } from './access-tab';
import { LogsTab } from './logs-tab';
import { SettingsTab } from '../settings/settings-tab';
import { ExpertTab } from '../expert/expert-tab';
import { AvailabilityTab } from '../availability/availability-tab';
import { DatabaseTab } from '../database/database-tab';
import { UsageTab } from '../usage-tab/usage-tab';
import { FileSharingTab } from '../filesharing/filesharing-tab';
import { BackupsTab } from '../backups-tab/backups-tab';
import { VpnTab } from '../vpn/vpn-tab';
import { AITab } from '../ai/ai-tab';
import { MailTab } from '../mail/mail-tab';

/** The sub-plan that builds each tab not built yet (none left after 3f). */
const LATER: Partial<Record<TabKey, string>> = {};

/** The registry: each tab's body. */
function TabBody({ tab, inst, opt }: { tab: TabKey; inst: InstanceView; opt: string | null }) {
  if (tab === 'overview') return <OverviewTab inst={inst} />;
  if (tab === 'settings') return <SettingsTab id={inst.id} opt={opt} />;
  if (tab === 'updates') return <InstanceUpdatesCard id={inst.id} />;
  if (tab === 'groups') return <GroupsTab inst={inst} />;
  if (tab === 'access') return <AccessTab inst={inst} />;
  if (tab === 'logs') return <LogsTab id={inst.id} />;
  if (tab === 'usage') return <UsageTab id={inst.id} />;
  if (tab === 'filesharing') return <FileSharingTab inst={inst} />;
  if (tab === 'expert') return <ExpertTab inst={inst} />;
  if (tab === 'availability') return <AvailabilityTab inst={inst} />;
  if (tab === 'database') return <DatabaseTab inst={inst} />;
  if (tab === 'backups') return <BackupsTab inst={inst} />;
  if (tab === 'vpn') return <VpnTab inst={inst} />;
  if (tab === 'ai') return <AITab inst={inst} />;
  if (tab === 'mail') return <MailTab id={inst.id} />;
  return <EmptyState title={'This tab is built in Plan ' + (LATER[tab] ?? '3')} />;
}

/** While the list loads, or when it can't be read: the id as the h1 (never an empty one). */
function Pending({ id, error }: { id: string; error?: Error | null }) {
  return (
    <div className="space-y-3">
      <div>
        <h1 className="truncate text-xl font-semibold" title={id}>
          {id}
        </h1>
        <Mono className="mt-1 text-sm text-text-muted">{id}</Mono>
      </div>
      {error ? (
        <div role="alert" className="text-sm text-danger-text">
          {error.message || 'The instances could not be read.'}
        </div>
      ) : (
        <Skeleton className="h-32" />
      )}
    </div>
  );
}

function Shown({ inst, tabParam, opt }: { inst: InstanceView; tabParam: string | null; opt: string | null }) {
  const id = inst.id;
  const { data: catalog } = useCatalog();
  const { data: runtime } = useRuntime();
  const { data: last } = useLastOp(id);
  const flash = usePageFlashFor(id);
  const del = useDeleteLauncher();

  const tabs = instanceTabs(inst, catalog?.[inst.template], runtime);
  const resolved = resolveTab(tabParam, tabs);

  // ?tab=delete (the old #apps/<id>/delete): the dialog, once per visit.
  const opened = React.useRef(false);
  React.useEffect(() => {
    if (resolved.openDelete && !opened.current) {
      opened.current = true;
      del.open(id);
    }
  }, [resolved.openDelete, del, id]);

  return (
    <div className="space-y-4">
      <InstanceHeader inst={inst} />
      {flash && <PageFlashNotice flash={flash} />}
      <InstanceNotices inst={inst} op={last} compat={inst.compat} />
      {resolved.note && (
        <p className="text-sm text-text-muted" data-tab-note="">
          {resolved.note}
        </p>
      )}
      <div>
        <TabBar id={id} tabs={tabs} active={resolved.tab} />
        <TabPanel tab={resolved.tab}>
          <TabBody tab={resolved.tab} inst={inst} opt={opt} />
        </TabPanel>
      </div>
    </div>
  );
}

/** opt: `?opt=<key>`, the Settings tab's option to scroll to (the old #apps/<id>/settings/<key>). */
export function InstancePage({ id, tab, opt = null }: { id: string; tab: string | null; opt?: string | null }) {
  const { data: instances, error } = useInstances();
  const inst = instances?.find((i) => i.id === id);
  let body: React.ReactNode;
  if (!instances) body = <Pending id={id} error={error} />;
  else if (!inst) body = <MissingPage id={id} />;
  // Keyed by id: another instance is a new visit (its own ?tab=delete, its own state).
  else body = <Shown key={inst.id} inst={inst} tabParam={tab} opt={opt} />;
  return <section className="p-4 md:p-6">{body}</section>;
}
