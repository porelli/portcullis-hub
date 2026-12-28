'use client';

/**
 * <AppShell nav>: the page frame of both apps (spec "Layout", "Screen sizes").
 *
 * - From md (768px) up: a left sidebar with the nav.
 * - Below md: a hamburger (aria-label "Open navigation") opens the nav in a
 *   drawer (Sheet); choosing an item closes it.
 *
 * The layout is decided as DataTable does (matchMedia + useSyncExternalStore,
 * mobile-first initial snapshot) and the CSS hides the other variant too:
 * the static export renders the mobile snapshot with the sidebar as
 * `hidden md:flex` and the hamburger as `md:hidden`, so a desktop browser
 * shows the sidebar from the first paint (no flash) before hydration.
 *
 * The header shows the portal name and the user (truncated, with a title
 * tooltip) and the theme toggle. The current item has aria-current="page".
 *
 * A path in FOCUSED_PATHS (the confirm page) gets that header only: no
 * sidebar, hamburger, drawer or nav. A path in BARE_PATHS (the people Stop
 * page) gets its children alone: no header either.
 *
 * Optional props, unset on the Hub (its shell is unchanged): `title`
 * replaces the portal name, `userMenu` the plain user text, `navFooter` sits
 * under the nav (sidebar and drawer), `drawerFooter` at the drawer's end,
 * `mainId` names the main element. A `native` nav item is a plain link.
 */
import * as React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Menu, type LucideIcon } from 'lucide-react';
import { cn } from '../lib/utils';
import { useMediaQuery } from '../lib/use-media-query';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '../sheet';
import { SessionContext } from './session-context';
import { ChromeContext } from './chrome-context';
import { ThemeToggle } from './theme';
import { BrandMark } from '../brand-mark';

export type NavBadge = {
  key: string;
  count: number;
  tone: 'neutral' | 'danger' | 'warn';
  label: string;
  /** An extra hook attribute, `data-<hook>="<key>"` (an old UI's, e.g. `upd-badge`). */
  hook?: string;
};

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Optional id for the link element. */
  id?: string;
  /** A count badge; called during render, so it may use hooks (always the same ones). */
  badge?: () => number | undefined;
  /** Multiple labelled badges; called during render, so it may use hooks (always the same ones). */
  badges?: () => NavBadge[] | undefined;
  /** A native link (not a Next.js Link; for separate exports like VPN). */
  native?: boolean;
  /** Other paths this item is current on (each also matches the paths below it). */
  match?: string[];
  /** Whether it is the current item, when the path can't say (absolute links of another export: the VPN page). */
  current?: boolean;
};

const MD = '(min-width: 768px)';

const strip = (p: string) => (p.length > 1 ? p.replace(/\/+$/, '') : p);

/** `/` matches only itself; any other href also matches the paths below it. */
export function isCurrent(pathname: string, href: string): boolean {
  const p = strip(pathname || '/');
  const h = strip(href);
  if (h === '/') return p === '/';
  return p === h || p.startsWith(h + '/');
}

/**
 * Pages in the focused layout: the small header only (logo, portal name,
 * user, theme toggle), no sidebar, drawer or nav. The confirm page: the
 * person arrives from an AI client's link to decide one thing.
 */
export const FOCUSED_PATHS = ['/confirm/'];

export function isFocusedPath(pathname: string): boolean {
  return FOCUSED_PATHS.some((p) => isCurrent(pathname, p));
}

/** Pages drawn alone, without the shell: the people Stop page. */
export const BARE_PATHS = ['/impersonation/stop/'];

export function isBarePath(pathname: string): boolean {
  return BARE_PATHS.some((p) => isCurrent(pathname, p));
}

function Badge({ get }: { get: () => number | undefined }) {
  const n = get();
  if (n === undefined) return null;
  return (
    <span className="ml-auto rounded-full bg-surface-2 px-2 text-xs font-medium tabular-nums text-text-muted">{n}</span>
  );
}

function Badges({ get }: { get: () => NavBadge[] | undefined }) {
  const badges = get();
  if (!badges) return null;
  return (
    <>
      {badges
        .filter((b) => b.count > 0)
        .map((b) => {
          const toneClasses =
            b.tone === 'danger'
              ? 'bg-danger text-danger-fg'
              : b.tone === 'warn'
                ? 'bg-warn text-warn-fg'
                : 'bg-surface-2 text-text-muted';
          return (
            <span
              key={b.key}
              data-badge={b.key}
              {...(b.hook ? { [`data-${b.hook}`]: b.key } : {})}
              title={b.label}
              className={cn('ml-auto rounded-full px-2 text-xs font-medium tabular-nums', toneClasses)}
            >
              <span aria-hidden="true">{b.count}</span>
              <span className="sr-only">{b.label}</span>
            </span>
          );
        })}
    </>
  );
}

/** A Next.js Link, or a plain link for a `native` item (another export: the browser loads it). */
function NavLink({ native, ...props }: React.ComponentProps<'a'> & { href: string; native?: boolean }) {
  return native ? <a {...props} /> : <Link {...props} />;
}

function NavList({ nav, onNavigate }: { nav: NavItem[]; onNavigate?: () => void }) {
  const pathname = usePathname() ?? '/';
  return (
    <ul className="flex flex-col gap-1">
      {nav.map((item) => {
        const current =
          item.current ?? (isCurrent(pathname, item.href) || (item.match ?? []).some((m) => isCurrent(pathname, m)));
        const Icon = item.icon;
        // The current item: text-accent on accent/10 (4.57:1 in the light
        // theme; accent/15 was 4.26, axe in ui/e2e). tokens' contrast.test.ts.
        return (
          <li key={item.href}>
            <NavLink
              native={item.native}
              href={item.href}
              onClick={onNavigate}
              aria-current={current ? 'page' : undefined}
              id={item.id}
              className={cn(
                'flex items-center gap-3 rounded px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
                current ? 'bg-accent/10 text-accent' : 'text-text-muted hover:bg-surface-2 hover:text-text'
              )}
              style={{ minHeight: 'var(--pc-touch)' }}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="truncate">{item.label}</span>
              {item.badge && <Badge get={item.badge} />}
              {item.badges && <Badges get={item.badges} />}
            </NavLink>
          </li>
        );
      })}
    </ul>
  );
}

export interface AppShellProps {
  nav: NavItem[];
  children: React.ReactNode;
  /** Replaces the portal name in the header. */
  title?: React.ReactNode;
  /** Right after `title` (with it set), unshrunk: the Hub's engine pill. */
  titleAside?: React.ReactNode;
  /** Replaces the plain user text in the header. */
  userMenu?: React.ReactNode;
  /** Under the nav, in the sidebar and the drawer. */
  navFooter?: React.ReactNode;
  /** At the drawer's end. */
  drawerFooter?: React.ReactNode;
  /** The main element's id. */
  mainId?: string;
}

export function AppShell(props: AppShellProps) {
  const bare = isBarePath(usePathname() ?? '/');
  if (bare) return <>{props.children}</>;
  return <Shell {...props} />;
}

function Shell({ nav, children, title, titleAside, userMenu, navFooter, drawerFooter, mainId }: AppShellProps) {
  // The full session when there is one (the Hub's header); the people
  // chrome passes title and userMenu, so it also runs on the VPN page's
  // reduced session (ChromeContext only).
  const full = React.useContext(SessionContext);
  const chrome = React.useContext(ChromeContext);
  const session = { portal_name: full?.portal_name ?? 'Portcullis', user: full?.user ?? chrome?.user ?? '' };
  const focused = isFocusedPath(usePathname() ?? '/');
  const isDesktop = useMediaQuery(MD);
  const [open, setOpen] = React.useState(false);

  // Leaving the phone layout closes the drawer (state adjusted during render).
  const [wasDesktop, setWasDesktop] = React.useState(isDesktop);
  if (wasDesktop !== isDesktop) {
    setWasDesktop(isDesktop);
    if (isDesktop) setOpen(false);
  }

  return (
    <div className="flex min-h-screen flex-col bg-bg text-text">
      <header className="flex items-center gap-2 border-b border-border bg-surface px-2 md:px-4">
        {!isDesktop && !focused && (
          <button
            type="button"
            aria-label="Open navigation"
            aria-expanded={open}
            aria-controls="pc-nav-drawer"
            onClick={() => setOpen(true)}
            className="inline-flex items-center justify-center rounded text-text-muted hover:bg-surface-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus md:hidden"
            style={{ minHeight: 'var(--pc-touch)', minWidth: 'var(--pc-touch)' }}
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
          </button>
        )}
        <BrandMark className="h-6 w-6 shrink-0" />
        {title !== undefined && titleAside !== undefined ? (
          // Right after the title (the Hub's engine pill), then the free space: the
          // title and the user button share the shrinking on a phone.
          <>
            <span className="min-w-0 truncate font-semibold">{title}</span>
            {titleAside}
            <span className="flex-1" aria-hidden="true" />
          </>
        ) : title !== undefined ? (
          <span className="min-w-0 flex-1 truncate font-semibold">{title}</span>
        ) : (
          <span className="min-w-0 flex-1 truncate font-semibold" title={session.portal_name}>
            {session.portal_name}
          </span>
        )}
        {userMenu !== undefined ? (
          userMenu
        ) : (
          <span className="min-w-0 max-w-[40%] truncate text-sm text-text-muted" title={session.user}>
            {session.user}
          </span>
        )}
        <ThemeToggle />
      </header>

      <div className="flex min-h-0 flex-1">
        {!focused && (
          <nav
            id="pc-sidebar"
            aria-label="Main"
            className={cn(
              'w-56 shrink-0 flex-col border-r border-border bg-surface p-2',
              isDesktop ? 'flex' : 'hidden md:flex'
            )}
          >
            <NavList nav={nav} />
            {navFooter}
          </nav>
        )}
        <main id={mainId} className="min-w-0 flex-1">
          {children}
        </main>
      </div>

      {!isDesktop && !focused && (
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent id="pc-nav-drawer" side="left" className="flex flex-col gap-4 p-4 pt-14">
            <SheetTitle>Navigation</SheetTitle>
            <SheetDescription className="sr-only">The sections of {session.portal_name}</SheetDescription>
            <nav aria-label="Main">
              <NavList nav={nav} onNavigate={() => setOpen(false)} />
              {navFooter}
            </nav>
            {drawerFooter !== undefined && <div className="mt-auto">{drawerFooter}</div>}
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
}
