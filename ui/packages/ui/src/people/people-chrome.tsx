'use client';

/**
 * <PeopleChrome>: people.<domain>'s chrome without anything that needs the
 * full session or the API (Plan 9g): it reads only the chrome's facts
 * (useChrome) and takes the nav, banner, Sign out and header as props, so
 * the VPN page mounts the same chrome off the VPN on its reduced session.
 * Its own module: the VPN bundle must not carry PeopleShell's Sign out (the
 * stop call) or the full session's read (check-offvpn.mjs).
 *
 * - #site-nav (the old site bar's root id) around the AppShell: the nav,
 *   navFooter under it, the header title with the mark, the user menu and
 *   the theme switch;
 * - the phone drawer ending with "Signed in as <user>" and Sign out;
 * - main#people around the page.
 */
import * as React from 'react';
import { AppShell, type NavItem } from '../shell/app-shell';
import { useChrome } from '../shell/chrome-context';
import { UserMenu } from './user-menu';

export interface PeopleChromeProps {
  nav: NavItem[];
  /** Above the chrome (the VPN page's link banner); the people app passes it in AppProviders' slot instead. */
  banner?: React.ReactNode;
  /** Sign out in each place: the user menu's item and the drawer's button. */
  signOut: (variant: 'menuitem' | 'button') => React.ReactNode;
  /** The header's title. */
  header?: React.ReactNode;
  /** Under the nav (Other sites). */
  navFooter?: React.ReactNode;
  /** The user menu's links as absolute links into the people app (UserMenu's linkBase: the VPN page). */
  linkBase?: string;
  children: React.ReactNode;
}

export function PeopleChrome({ nav, banner, signOut, header, navFooter, linkBase, children }: PeopleChromeProps) {
  const { user } = useChrome();
  return (
    <>
      {banner}
      <div id="site-nav">
        <AppShell
          nav={nav}
          mainId="people"
          title={header ?? ''}
          navFooter={navFooter}
          userMenu={<UserMenu user={user} signOut={signOut('menuitem')} linkBase={linkBase} />}
          drawerFooter={
            <div className="flex flex-col gap-2 border-t border-border pt-4">
              <p className="truncate text-sm text-text-muted">
                Signed in as <strong className="text-text">{user}</strong>
              </p>
              {signOut('button')}
            </div>
          }
        >
          {children}
        </AppShell>
      </div>
    </>
  );
}
