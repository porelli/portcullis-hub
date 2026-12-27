export { Button, ReadOnlyReasonScope, type ButtonProps } from './button';
export { Badge, type BadgeProps } from './badge';
export * from './dialog';
export { ConfirmProvider, confirm } from './confirm-dialog';
export {
  TypedConfirmProvider,
  typedConfirm,
  type TypedConfirmOption,
  type TypedConfirmOptions,
} from './typed-confirm-dialog';
export * from './sheet';
export * from './dropdown-menu';
export { Input, type InputProps } from './input';
export { Label } from './label';
export * from './form';
export * from './table';
export { DataTable } from './data-table';
export { toast, Toaster } from './toast';
export { Skeleton } from './skeleton';
export { EmptyState, type EmptyStateProps } from './empty-state';
export { NotFound, type NotFoundProps } from './not-found';
export { Mono, type MonoProps } from './mono';
export { SafeHtml, safeLinkHref } from './safe-html';
export { BrandMark, type BrandMarkProps } from './brand-mark';
export { cn } from './lib/utils';
export { useMediaQuery } from './lib/use-media-query';
export { SessionProvider, useSession, useSessionQuery, SESSION_QUERY_KEY } from './shell/session';
export { useCanWrite, READ_ONLY_REASON } from './shell/session-context';
export { ThemeProvider, ThemeToggle, useTheme, type Theme } from './shell/theme';
export {
  AppShell,
  FOCUSED_PATHS,
  isFocusedPath,
  BARE_PATHS,
  isBarePath,
  type AppShellProps,
  type NavItem,
  type NavBadge,
} from './shell/app-shell';
export {
  ImpersonationBanner,
  ImpersonationStop,
  useStopImpersonation,
  type StopOutcome,
} from './shell/impersonation-banner';
export { submitSignOut, addReferrerMeta } from './shell/banner-parts';
export { usePoll, useDocumentVisible } from './shell/use-poll';
export { useQueryParam } from './shell/query-param';
export { useLegacyRedirect } from './shell/legacy-redirect';
export { AppProviders, createQueryClient, type AppProvidersProps } from './shell/providers';
export {
  freshAuth,
  cancelFreshAuth,
  useFreshAuth,
  FreshAuthError,
  type FreshAuthInfo,
  type FreshAuthOptions,
  type FreshAuthProof,
  type FreshAuthResult,
  type FreshAuthFailure,
} from './freshauth/opener';
export { handleFreshAuthCallback, type FreshAuthMessage } from './freshauth/callback';
export {
  agoWords,
  formatHubDateTime,
  formatHubDateTimeSeconds,
  formatHubHHMM,
  hubDate,
  shortHubDateTime,
} from './lib/hub-time';
export { ConfirmPage } from './confirm/confirm-page';
export { ID_RE, matches, relativeIn, FINAL, finalWords, type FinalWords } from './confirm/confirm-model';
export { prettyJSONText } from './confirm/pretty-json';
export { rolesOf, useRoles, has, PERMS, type Perm, type Roles } from './people/roles';
export { PEOPLE_NAV, peopleNav, otherSites } from './people/nav';
export { PeopleShell, type PeopleShellProps } from './people/people-shell';
export { UserMenu, UserDrawerFooter, type UserMenuProps } from './shell/user-menu';
export { SignOutForm, type SignOutFormProps } from './people/sign-out';
export { OtherSites, type OtherSitesProps } from './shell/other-sites';
export { personHref, groupHref, peopleAbs, hubHref, hubLinkProps, peopleRefHref } from './people/links';
export { safeURL } from './lib/safe-url';
// The people kit (Plan 9.0 Task 5): 9a–9g build on these.
export { ShownOnceSecret, PD_DIALOG_CLOSE, PD_DIALOG_TITLE_ID, type ShownOnceSecretProps } from './people/shown-once';
export { putShownOnce, takeShownOnce, SHOWN_ONCE_FLASH_MS, type ShownOnceBox } from './people/shown-once-flash';
export { useDay, dayIn, utcHHMM } from './people/time';
export {
  useDirectory,
  invalidateDirectory,
  fetchDirectory,
  pickSource,
  DIRECTORY_KEY,
  type AnyDirectoryView,
  type DirectoryPeopleView,
} from './people/directory';
export {
  pickMatches,
  pickProblem,
  pickCanonical,
  PICK_MAX,
  type PickKind,
  type PickSource,
  type PickPerson,
  type PickGroup,
  type PickProblem,
  type PickOptions,
} from './people/pick';
export { PickInput, type PickInputProps } from './people/pick-input';
export { usePeopleFresh, IMPERSONATING_FRESH_TEXT } from './people/fresh';
// Plan 9g: the chrome's session facts (full or the VPN page's reduced session) and the API-free people chrome.
export { ChromeContext, useChrome, chromeOf, type Chrome } from './shell/chrome-context';
export { SessionContext } from './shell/session-context';
export { type ImpersonationBannerProps } from './shell/impersonation-banner';
export { peopleStopURL, LinkImpersonationBanner } from './shell/banner-parts';
export { BaseProviders, type BaseProvidersProps } from './shell/base-providers';
export { PeopleChrome, type PeopleChromeProps } from './people/people-chrome';
// The leave-unsaved guard (Plan 3b; shared since Plan 9d: Hub and people.<domain>).
export {
  LeaveGuardProvider,
  useLeaveGuard,
  useGuardedNavigate,
  useLeaveAsk,
  useClearLeaveGuards,
  useClearLeaveGuardsOf,
  type LeaveWords,
} from './shell/leave-guard';
