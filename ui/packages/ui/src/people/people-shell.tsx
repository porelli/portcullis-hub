'use client';

/**
 * <PeopleShell>: people.<domain>'s chrome (mockups pdesk / pphone):
 * PeopleChrome (people-chrome.tsx) with the nav by role (peopleNav),
 * "Other sites" under it, the header "People · <domain>" and SignOutForm.
 *
 * The app mounts it inside <AppProviders>, and passes the impersonation
 * banner in AppProviders' `banner` slot (above the session gate, so its
 * unknown state can draw). Only the banner and Sign out call the API. A
 * bare path (the Stop page) gets its children alone.
 */
import * as React from 'react';
import { usePathname } from 'next/navigation';
import { isBarePath } from '../shell/app-shell';
import { useSession } from '../shell/session';
import { useRoles } from './roles';
import { peopleNav } from './nav';
import { OtherSites } from '../shell/other-sites';
import { SignOutForm } from './sign-out';
import { PeopleChrome } from './people-chrome';

export interface PeopleShellProps {
  children: React.ReactNode;
}

export function PeopleShell({ children }: PeopleShellProps) {
  // A bare path (the Stop page) is drawn alone and may have no session yet.
  if (isBarePath(usePathname() ?? '/')) return <>{children}</>;
  return <Chrome>{children}</Chrome>;
}

const signOutForm = (variant: 'menuitem' | 'button') => <SignOutForm variant={variant} />;

function Chrome({ children }: PeopleShellProps) {
  const session = useSession();
  const roles = useRoles();
  const nav = React.useMemo(() => peopleNav(roles), [roles]);
  const title = `People · ${session.domain}`;
  return (
    <PeopleChrome
      nav={nav}
      header={<span title={title}>{title}</span>}
      navFooter={<OtherSites current="people" />}
      signOut={signOutForm}
    >
      {children}
    </PeopleChrome>
  );
}
