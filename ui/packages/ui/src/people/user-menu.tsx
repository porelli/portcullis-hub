'use client';

/**
 * <UserMenu user signOut>: the people header's user menu (the mockup's
 * umenu): button#who (#who-name, "Signed in as <user>" as its title) opens
 * "Signed in as <user>", Your page, Your sign-in methods, then the Sign
 * out control the caller passes (<SignOutForm variant="menuitem">). It makes
 * no API call: 9g mounts it off the VPN with its own sign-out.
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
import { personHref } from './links';

export interface UserMenuProps {
  user: string;
  signOut: React.ReactNode;
}

const itemClass = 'flex items-center gap-2';

export function UserMenu({ user, signOut }: UserMenuProps) {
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
        <DropdownMenuItem asChild>
          <Link href={personHref(user)} className={itemClass} style={{ minHeight: 'var(--pc-touch)' }}>
            <User className="h-4 w-4 shrink-0" aria-hidden="true" />
            Your page
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href="/signin/" className={itemClass} style={{ minHeight: 'var(--pc-touch)' }}>
            <KeyRound className="h-4 w-4 shrink-0" aria-hidden="true" />
            Your sign-in methods
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {signOut}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
