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
import { useQuery } from '@tanstack/react-query';
import { AppProviders, AppShell, ImpersonationBanner, type NavItem } from '@portcullis/ui';
import { api, unwrap, type UpdatesList } from '@portcullis/api';
import { badgeCounts, updatesNavBadges } from '../lib/updates/badges';

/** The Hub's 9 sections (spec "Layout"), in this order. */
function useHubNav(): NavItem[] {
  const { data: updatesList } = useQuery({
    queryKey: ['updates'],
    queryFn: async () => {
      const res = await api.GET('/api/updates', {});
      return unwrap<UpdatesList>(res);
    },
  });

  return [
    { href: '/apps/', label: 'Apps', icon: Boxes },
    {
      href: '/updates/',
      label: 'Updates',
      icon: RefreshCw,
      id: 'updates-tab',
      badges: () => updatesNavBadges(badgeCounts(updatesList)),
    },
    { href: '/backups/', label: 'Backups', icon: DatabaseBackup },
    { href: '/doctor/', label: 'Doctor', icon: Stethoscope },
    { href: '/usage/', label: 'Usage', icon: BarChart3 },
    { href: '/live/', label: 'Live', icon: Activity },
    { href: '/access/', label: 'Access', icon: KeyRound },
    { href: '/settings/', label: 'Settings', icon: Settings },
    { href: '/audit/', label: 'Audit', icon: ScrollText },
  ];
}

function HubShellInner({ children }: { children: React.ReactNode }) {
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
      <HubShellInner>{children}</HubShellInner>
    </AppProviders>
  );
}
