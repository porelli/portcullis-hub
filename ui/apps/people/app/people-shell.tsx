'use client';

import { AppWindow, KeyRound, Users, UsersRound } from 'lucide-react';
import { AppProviders, AppShell, ImpersonationBanner, type NavItem } from '@portcullis/ui';

/** people.<domain>'s own nav, in this order. */
export const PEOPLE_NAV: NavItem[] = [
  { href: '/', label: 'People', icon: Users },
  { href: '/groups/', label: 'Groups', icon: UsersRound },
  { href: '/signin/', label: 'Sign-in', icon: KeyRound },
  { href: '/my-apps/', label: 'My apps', icon: AppWindow },
];

export function PeopleShell({ children }: { children: React.ReactNode }) {
  return (
    <AppProviders>
      <ImpersonationBanner />
      <AppShell nav={PEOPLE_NAV}>{children}</AppShell>
    </AppProviders>
  );
}
