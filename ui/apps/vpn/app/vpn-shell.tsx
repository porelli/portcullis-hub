'use client';

/**
 * <VPNShell>: the people chrome on the VPN page, off the VPN (Plan 9g). It
 * makes no API call of its own and reads only the chrome's facts
 * (useChrome, from GET /vpn/api/session):
 * - the nav is the everyone items of PEOPLE_NAV (the reduced session has no
 *   roles: no SSH access or Setup, even for their holders), each a native
 *   absolute link into people_url (those pages are VPN-only; core's gate
 *   answers for them off the VPN), VPN devices current; an unusable
 *   people_url leaves only VPN devices;
 * - no domain or portal name in the header (none in the body), no Other
 *   sites;
 * - the banner's Stop is a link to the people Stop page;
 * - Sign out is the POST form to https://auth.<domain>/oauth2/sign_out
 *   (<domain> from people_url's people.<domain> host); while
 *   impersonating, "Stop and sign out" is a link to the people Stop page
 *   (the stop endpoint is VPN-only).
 */
import * as React from 'react';
import { LogOut } from 'lucide-react';
import {
  DropdownMenuItem,
  LinkImpersonationBanner,
  PEOPLE_NAV,
  PeopleChrome,
  addReferrerMeta,
  cn,
  peopleStopURL,
  safeURL,
  useChrome,
  type NavItem,
} from '@portcullis/ui/vpn';

/** The people app's base URL with a trailing slash, or '' when people_url isn't a usable https URL. */
export function peopleBase(peopleURL: string): string {
  const u = safeURL(peopleURL);
  return u ? u.replace(/\/*$/, '/') : '';
}

/** The everyone items, as native absolute links into the people app; VPN devices current. */
export function vpnNav(peopleURL: string): NavItem[] {
  const base = peopleBase(peopleURL);
  return PEOPLE_NAV.filter((i) => i.who === 'all' && (base !== '' || i.key === 'vpn')).map((i) => ({
    href: base ? base + i.href.slice(1) : i.href,
    label: i.label,
    icon: i.icon,
    native: true,
    current: i.key === 'vpn',
  }));
}

const DOMAIN_RE = /^[a-z0-9.-]+$/;

/** https://auth.<domain>/oauth2/sign_out from people_url (https://people.<domain>/), or ''. */
export function signOutURL(peopleURL: string): string {
  const u = safeURL(peopleURL);
  if (!u) return '';
  let url: URL;
  try {
    url = new URL(u);
  } catch {
    return '';
  }
  if (url.protocol !== 'https:' || !url.hostname.startsWith('people.')) return '';
  const domain = url.hostname.slice('people.'.length);
  if (!DOMAIN_RE.test(domain) || !domain.includes('.')) return '';
  return `https://auth.${domain}/oauth2/sign_out`;
}

const buttonClass = cn(
  'inline-flex w-full items-center justify-center gap-2 rounded border border-border px-4 text-sm font-medium',
  'hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus'
);

function SignOut({ variant }: { variant: 'menuitem' | 'button' }) {
  const chrome = useChrome();
  const content = (label: string) => (
    <>
      <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </>
  );
  if (chrome.impersonation) {
    const stop = peopleStopURL(chrome.peopleURL);
    if (!stop) return null;
    const link = (
      <a
        id="pn-sign-out"
        href={stop}
        className={variant === 'menuitem' ? 'flex w-full items-center gap-2' : buttonClass}
        style={{ minHeight: 'var(--pc-touch)' }}
      >
        {content('Stop and sign out')}
      </a>
    );
    return variant === 'menuitem' ? <DropdownMenuItem asChild>{link}</DropdownMenuItem> : link;
  }
  const action = signOutURL(chrome.peopleURL);
  if (!action) return null;
  const submit = (
    <button
      type="submit"
      id="pn-sign-out"
      className={variant === 'menuitem' ? 'flex w-full items-center gap-2 text-left' : buttonClass}
      style={{ minHeight: 'var(--pc-touch)' }}
    >
      {content('Sign out')}
    </button>
  );
  return (
    <form method="post" action={action} encType="text/plain" data-pn-signout="" onSubmit={() => addReferrerMeta()}>
      {variant === 'menuitem' ? (
        // Keep the menu (and this form) open: the click submits the form.
        <DropdownMenuItem asChild onSelect={(e) => e.preventDefault()}>
          {submit}
        </DropdownMenuItem>
      ) : (
        submit
      )}
    </form>
  );
}

const signOut = (variant: 'menuitem' | 'button') => <SignOut variant={variant} />;

export function VPNShell({ children }: { children: React.ReactNode }) {
  const { peopleURL } = useChrome();
  const nav = React.useMemo(() => vpnNav(peopleURL), [peopleURL]);
  return (
    <PeopleChrome
      nav={nav}
      header="People"
      banner={<LinkImpersonationBanner />}
      signOut={signOut}
      linkBase={peopleBase(peopleURL)}
    >
      {children}
    </PeopleChrome>
  );
}
