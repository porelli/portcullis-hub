'use client';

import {
  Activity,
  BarChart3,
  Boxes,
  DatabaseBackup,
  KeyRound,
  RefreshCw,
  ScrollText,
  Settings,
  Stethoscope,
} from 'lucide-react';
import { usePathname } from 'next/navigation';
import { AppProviders, AppShell, ImpersonationBanner, isFocusedPath, type NavItem } from '@portcullis/ui';
import { badgeCounts, updatesNavBadges } from '../lib/updates/badges';
import { useUpdatesList } from '../lib/updates/queries';
import { appsNavBadges, attentionIds } from '../lib/apps/attention';
import { useDrift, useInstanceOps, useInstances, useMissingGroups } from '../lib/apps/queries';
import { backupsNavBadges } from '../lib/backups/badges';
import { doctorNavBadges } from '../lib/doctor/badges';
import { settingsNavBadges } from '../lib/hub-settings/attention';
import { useNavCounts } from '../lib/nav/queries';
import { OpProgressProvider } from '../components/op/op-progress-context';
import { DeleteLauncherProvider, SetupLauncherProvider } from '../components/apps/launchers';
import { LeaveGuardProvider } from '../components/instance/leave-guard';
import { FolderDialogsProvider } from '../components/hub-settings/storage/folder-dialogs';
import { PageFlashProvider } from '../components/instance/page-flash';
import { DeletedResultsProvider } from '../components/delete/deleted-result';

/** The Hub's 9 sections (spec "Layout"), in this order. */
function useHubNav(): NavItem[] {
  const { data: updatesList } = useUpdatesList({ poll: false });
  // The Apps count: the instances that need attention (drift, a missing
  // group, a failed last operation, the error state).
  const { data: instances } = useInstances();
  const { data: drift } = useDrift();
  const { data: missing } = useMissingGroups();
  const { data: ops } = useInstanceOps();
  const { data: navCounts } = useNavCounts();

  return [
    {
      href: '/apps/',
      label: 'Apps',
      icon: Boxes,
      id: 'apps-tab',
      badges: () => (instances ? appsNavBadges(attentionIds(instances, drift, missing, ops).size) : undefined),
    },
    {
      href: '/updates/',
      label: 'Updates',
      icon: RefreshCw,
      id: 'updates-tab',
      badges: () => updatesNavBadges(badgeCounts(updatesList)),
    },
    {
      href: '/backups/',
      label: 'Backups',
      icon: DatabaseBackup,
      id: 'backups-tab',
      badges: () => backupsNavBadges(navCounts),
    },
    {
      href: '/doctor/',
      label: 'Doctor',
      icon: Stethoscope,
      id: 'doctor-tab',
      badges: () => doctorNavBadges(navCounts),
    },
    { href: '/usage/', label: 'Usage', icon: BarChart3, id: 'usage-tab' },
    { href: '/live/', label: 'Live', icon: Activity, id: 'live-tab' },
    { href: '/access/', label: 'Access', icon: KeyRound },
    {
      href: '/settings/',
      label: 'Settings',
      icon: Settings,
      id: 'settings-tab',
      badges: () => settingsNavBadges(navCounts),
    },
    { href: '/audit/', label: 'Audit', icon: ScrollText },
  ];
}

function HubShellInner({ children }: { children: React.ReactNode }) {
  // A focused page (the confirm page) has no nav: none of its count reads either.
  const focused = isFocusedPath(usePathname() ?? '/');
  if (focused) {
    return (
      <>
        <ImpersonationBanner />
        <AppShell nav={[]}>{children}</AppShell>
      </>
    );
  }
  return <HubNavShell>{children}</HubNavShell>;
}

function HubNavShell({ children }: { children: React.ReactNode }) {
  const nav = useHubNav();
  return (
    <>
      <ImpersonationBanner />
      <AppShell nav={nav}>{children}</AppShell>
    </>
  );
}

export function HubShell({ children }: { children: React.ReactNode }) {
  return (
    <AppProviders>
      {/* Inside AppProviders: its ConfirmProvider draws the leave dialog. */}
      <LeaveGuardProvider>
        {/* The shared-folder dialogs: the Storage card's and the instance folder setting's assignment preview. */}
        <FolderDialogsProvider>
          <PageFlashProvider>
            <OpProgressProvider>
              {/* Results outside the setup launcher: a new create forgets its id's old delete result. */}
              <DeletedResultsProvider>
                <SetupLauncherProvider>
                  <DeleteLauncherProvider>
                    <HubShellInner>{children}</HubShellInner>
                  </DeleteLauncherProvider>
                </SetupLauncherProvider>
              </DeletedResultsProvider>
            </OpProgressProvider>
          </PageFlashProvider>
        </FolderDialogsProvider>
      </LeaveGuardProvider>
    </AppProviders>
  );
}
