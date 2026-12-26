'use client';

/**
 * <PeopleShell>: people.<domain>'s chrome (mockups pdesk / pphone):
 * - the impersonation banner above everything;
 * - in #site-nav (the old site bar's root id) the AppShell with the nav by
 *   role (peopleNav), "Other sites" under it, the header "People · <domain>"
 *   with the mark, the user menu and the theme switch;
 * - the phone drawer ending with "Signed in as <user>" and Sign out;
 * - main#people around the page.
 *
 * The app mounts it inside <AppProviders>. Only the banner and Sign out
 * call the API; the nav, header, menu and drawer read the session alone
 * and take those two as props, so 9g can mount the same chrome off the VPN.
 */
import * as React from 'react';
import { AppShell } from '../shell/app-shell';
import { useSession } from '../shell/session';
import { ImpersonationBanner } from '../shell/impersonation-banner';
import { useRoles } from './roles';
import { peopleNav } from './nav';
import { OtherSites } from './other-sites';
import { UserMenu } from './user-menu';
import { SignOutForm } from './sign-out';

export interface PeopleShellProps {
  children: React.ReactNode;
}

export function PeopleShell({ children }: PeopleShellProps) {
  const session = useSession();
  const roles = useRoles();
  const nav = React.useMemo(() => peopleNav(roles), [roles]);
  const title = `People · ${session.domain}`;
  return (
    <>
      <ImpersonationBanner />
      <div id="site-nav">
        <AppShell
          nav={nav}
          mainId="people"
          title={<span title={title}>{title}</span>}
          navFooter={<OtherSites />}
          userMenu={<UserMenu user={session.user} signOut={<SignOutForm variant="menuitem" />} />}
          drawerFooter={
            <div className="flex flex-col gap-2 border-t border-border pt-4">
              <p className="truncate text-sm text-text-muted">
                Signed in as <strong className="text-text">{session.user}</strong>
              </p>
              <SignOutForm variant="button" />
            </div>
          }
        >
          {children}
        </AppShell>
      </div>
    </>
  );
}
