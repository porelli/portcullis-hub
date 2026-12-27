'use client';

/**
 * <UserMenu user signOut>: the header's user menu on people.<domain> and
 * the Hub (the mockup's umenu): button#who (#who-name, "Signed in as
 * <user>" as its title) opens "Signed in as <user>", Your page, Your
 * sign-in methods, then the Sign out control the caller passes
 * (<SignOutForm variant="menuitem">). It makes no API call: 9g mounts it
 * off the VPN with its own sign-out.
 *
 * <UserDrawerFooter user signOut>: the phone drawer's end, "Signed in as
 * <user>" and Sign out (<SignOutForm variant="button">).
 */
import * as React from 'react';
import Link from 'next/link';
import { ChevronDown, KeyRound, User } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../dropdown-menu';
import { personHref } from '../people/links';

export interface UserMenuProps {
  user: string;
  signOut: React.ReactNode;
  /**
   * The people app's absolute base URL (with its trailing slash): the
   * links become plain absolute links into it (the VPN page, another
   * export). Unset: in-app links.
   */
  linkBase?: string;
}

const itemClass = 'flex items-center gap-2';

/** An in-app Link, or a plain absolute link into the people app when base is set. */
function MenuLink({ base, href, ...props }: React.ComponentProps<'a'> & { base?: string; href: string }) {
  return base !== undefined ? <a href={base + href.slice(1)} {...props} /> : <Link href={href} {...props} />;
}

export function UserMenu({ user, signOut, linkBase }: UserMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          id="who"
          aria-haspopup="menu"
          title={`Signed in as ${user}`}
          className="inline-flex min-w-0 max-w-[40%] items-center gap-1 rounded px-2 text-sm text-text-muted hover:bg-surface-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          style={{ minHeight: 'var(--pc-touch)' }}
        >
          <User className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span id="who-name" className="truncate">
            {user}
          </span>
          <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="truncate text-xs font-normal text-text-muted">
          Signed in as <strong className="text-text">{user}</strong>
        </DropdownMenuLabel>
        {/* An empty linkBase is an unusable people URL: no links then. */}
        {linkBase !== '' && (
          <>
            <DropdownMenuItem asChild>
              <MenuLink
                base={linkBase}
                href={personHref(user)}
                className={itemClass}
                style={{ minHeight: 'var(--pc-touch)' }}
              >
                <User className="h-4 w-4 shrink-0" aria-hidden="true" />
                Your page
              </MenuLink>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <MenuLink base={linkBase} href="/signin/" className={itemClass} style={{ minHeight: 'var(--pc-touch)' }}>
                <KeyRound className="h-4 w-4 shrink-0" aria-hidden="true" />
                Your sign-in methods
              </MenuLink>
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuSeparator />
        {signOut}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function UserDrawerFooter({ user, signOut }: { user: string; signOut: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2 border-t border-border pt-4">
      <p className="truncate text-sm text-text-muted">
        Signed in as <strong className="text-text">{user}</strong>
      </p>
      {signOut}
    </div>
  );
}
