/**
 * People nav model: the sidebar items and other sites links.
 */
import {
  Users,
  UsersRound,
  Network,
  AppWindow,
  KeyRound,
  Wifi,
  Terminal,
  Settings,
  type LucideIcon,
} from 'lucide-react';
import type { Session } from '@portcullis/api';
import type { NavItem } from '../shell/app-shell';
import { safeURL } from '../lib/safe-url';
import type { Roles } from './roles';
import { has } from './roles';

type PeopleNavItem = {
  key: string;
  href: string;
  label: string;
  icon: LucideIcon;
  who: 'all' | 'ssh' | 'admin';
  /** Other routes the item is current on. */
  match?: string[];
};

/**
 * The people nav items in order, as the mockup's PNAV.
 * Each has key, href, label, icon, and who sees it.
 */
export const PEOPLE_NAV: readonly PeopleNavItem[] = [
  // People is also current on the person and invite pages (/people/?name=…, /people/?action=new…).
  {
    key: 'people',
    href: '/',
    label: 'People',
    icon: Users,
    who: 'all',
    match: ['/people/'],
  },
  {
    key: 'groups',
    href: '/groups/',
    label: 'Groups',
    icon: UsersRound,
    who: 'all',
  },
  { key: 'org', href: '/org/', label: 'Org chart', icon: Network, who: 'all' },
  {
    key: 'myapps',
    href: '/my-apps/',
    label: 'My apps',
    icon: AppWindow,
    who: 'all',
  },
  {
    key: 'signin',
    href: '/signin/',
    label: 'Sign-in',
    icon: KeyRound,
    who: 'all',
  },
  { key: 'vpn', href: '/vpn/', label: 'VPN devices', icon: Wifi, who: 'all' },
  {
    key: 'ssh',
    href: '/ssh/',
    label: 'SSH access',
    icon: Terminal,
    who: 'ssh',
  },
  {
    key: 'setup',
    href: '/setup/',
    label: 'Setup',
    icon: Settings,
    who: 'admin',
  },
] as const;

/**
 * Build the nav items for the given roles. ssh is shown when has(r, 'ssh_access'),
 * and admin when r.admin. vpn is a native link (native: true): it is another export (9g).
 */
export function peopleNav(r: Roles): NavItem[] {
  const items: NavItem[] = [];

  for (const item of PEOPLE_NAV) {
    if (item.who === 'admin' && !r.admin) continue;
    if (item.who === 'ssh' && !has(r, 'ssh_access')) continue;

    items.push({
      href: item.href,
      label: item.label,
      icon: item.icon,
      native: item.key === 'vpn',
      ...(item.match ? { match: item.match } : {}),
    });
  }

  return items;
}

type OtherSite = {
  key: 'portal' | 'hub';
  label: string;
  href: string;
};

/**
 * Other sites links: Portal → https://<domain>/ (when domain matches ^[a-z0-9.-]+$),
 * Hub → hub_url (for admins only). Each href passes safeURL (https, or http on an http page),
 * and an unsafe one drops the item.
 */
export function otherSites(s: Session, r: Roles): OtherSite[] {
  const sites: OtherSite[] = [];

  // Portal: for all when domain matches the pattern
  if (s.domain && /^[a-z0-9.-]+$/.test(s.domain)) {
    const portalHref = safeURL(`https://${s.domain}/`);
    if (portalHref) {
      sites.push({ key: 'portal', label: 'Portal', href: portalHref });
    }
  }

  // Hub: for admins only when hub_url is safe
  if (r.admin && s.hub_url) {
    const hubHref = safeURL(s.hub_url);
    if (hubHref) {
      sites.push({ key: 'hub', label: 'Hub', href: hubHref });
    }
  }

  return sites;
}
