/**
 * @portcullis/ui/vpn: the VPN export's own entry (Plan 9g). Only what
 * people.<domain>/vpn/ uses, each from its own module, so the VPN bundle
 * never carries the full barrel (index.ts), whose other modules hold root
 * paths that are VPN-only in server mode ('/api/session',
 * '/api/me/impersonation/stop'). Turbopack sometimes evaluates a barrel
 * whole once many modules import it; this entry holds nothing that may not
 * be in the VPN bundle. check-offvpn.mjs proves it on every build.
 *
 * Never add a module here that imports shell/session.tsx,
 * shell/impersonation-banner.tsx or people/sign-out.tsx.
 */
export { Button } from './button';
export { Badge } from './badge';
export { confirm } from './confirm-dialog';
export { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from './sheet';
export { DropdownMenuItem } from './dropdown-menu';
export { Input } from './input';
export { DataTable } from './data-table';
export { toast } from './toast';
export { Skeleton } from './skeleton';
export { Mono } from './mono';
export { cn } from './lib/utils';
export { useMediaQuery } from './lib/use-media-query';
export { safeURL } from './lib/safe-url';
export { agoWords, hubDate } from './lib/hub-time';
export { useCanWrite, READ_ONLY_REASON } from './shell/session-context';
export { ChromeContext, useChrome, type Chrome } from './shell/chrome-context';
export { type NavItem } from './shell/app-shell';
export { addReferrerMeta, peopleStopURL, LinkImpersonationBanner } from './shell/banner-parts';
export { BaseProviders } from './shell/base-providers';
export {
  FreshAuthError,
  type FreshAuthInfo,
  type FreshAuthOptions,
  type FreshAuthProof,
  type FreshAuthResult,
} from './freshauth/opener';
export { PEOPLE_NAV } from './people/nav';
export { PD_DIALOG_CLOSE, PD_DIALOG_TITLE_ID } from './people/shown-once';
export { usePeopleFresh } from './people/fresh';
export { PeopleChrome } from './people/people-chrome';
