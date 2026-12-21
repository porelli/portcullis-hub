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
import { AppProviders, AppShell, ImpersonationBanner, type NavItem } from '@portcullis/ui';

/** The Hub's 9 sections (spec "Layout"), in this order. */
export const HUB_NAV: NavItem[] = [
  { href: '/apps/', label: 'Apps', icon: Boxes },
  { href: '/updates/', label: 'Updates', icon: RefreshCw },
  { href: '/backups/', label: 'Backups', icon: DatabaseBackup },
  { href: '/doctor/', label: 'Doctor', icon: Stethoscope },
  { href: '/usage/', label: 'Usage', icon: BarChart3 },
  { href: '/live/', label: 'Live', icon: Activity },
  { href: '/access/', label: 'Access', icon: KeyRound },
  { href: '/settings/', label: 'Settings', icon: Settings },
  { href: '/audit/', label: 'Audit', icon: ScrollText },
];

export function HubShell({ children }: { children: React.ReactNode }) {
  return (
    <AppProviders>
      <ImpersonationBanner />
      <AppShell nav={HUB_NAV}>{children}</AppShell>
    </AppProviders>
  );
}
