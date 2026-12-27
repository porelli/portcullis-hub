'use client';

/**
 * <SignOutForm variant>: Sign out, as the old site bar's (contract §5 "Sign
 * out", TestNavSignOut / TestBarSignOut): a POST form with no fields
 * (enctype text/plain, data-pn-signout) to https://auth.<domain>/oauth2/sign_out,
 * its control #pn-sign-out. On submit the strict-origin referrer meta goes
 * in first (core's sign-out guard checks the origin).
 *
 * While impersonating it reads "Stop and sign out" and runs Stop first:
 * - stopped: Stop posts its own answer's sign_out;
 * - already ended (404), or stopped without a usable sign_out: the same
 *   sign-out POST, from a new attached form (this one may have unmounted);
 * - failed: the reason inline (role="alert"), and nothing is posted.
 * On the Hub listener, whose session can't run Stop (a people-only route),
 * "Stop and sign out" is a link to the people Stop page instead (the
 * user's pick, Plan 11 Task 4); without a usable people_url it is the plain
 * Sign out, with a hint (data-pn-signout-hint) that the impersonation keeps
 * running until its end.
 *
 * `domain` must be a plain host name (^[a-z0-9.-]+$), else nothing is drawn.
 * The variants: "button" (the drawer), "menuitem" (the user menu, inside a
 * DropdownMenuContent, with "ends signing in as <target> first").
 */
import * as React from 'react';
import { LogOut } from 'lucide-react';
import { cn } from '../lib/utils';
import { DropdownMenuItem } from '../dropdown-menu';
import { useSession } from '../shell/session';
import { addReferrerMeta, peopleStopURL, submitSignOut, useStopImpersonation } from '../shell/impersonation-banner';

const DOMAIN_RE = /^[a-z0-9.-]+$/;

const buttonClass = cn(
  'inline-flex w-full items-center justify-center gap-2 rounded border border-border px-4 text-sm font-medium',
  'hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50'
);

/** The Hub's "Stop and sign out" while impersonating: a plain link to the people Stop page. */
function StopPageLink({ variant, href, target }: { variant: 'button' | 'menuitem'; href: string; target: string }) {
  const content = (
    <>
      <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>Stop and sign out</span>
    </>
  );
  if (variant === 'menuitem') {
    return (
      <DropdownMenuItem asChild>
        <a
          id="pn-sign-out"
          href={href}
          className="flex w-full flex-wrap items-center gap-2 text-left"
          style={{ minHeight: 'var(--pc-touch)' }}
        >
          {content}
          <span className="ml-auto text-xs text-text-muted">ends signing in as {target} first</span>
        </a>
      </DropdownMenuItem>
    );
  }
  return (
    <a id="pn-sign-out" href={href} className={buttonClass} style={{ minHeight: 'var(--pc-touch)' }}>
      {content}
    </a>
  );
}

export interface SignOutFormProps {
  variant: 'button' | 'menuitem';
}

export function SignOutForm({ variant }: SignOutFormProps) {
  const session = useSession();
  const { stop, busy } = useStopImpersonation();
  const [error, setError] = React.useState('');
  const imp = session.impersonation;

  if (!DOMAIN_RE.test(session.domain)) return null;
  const action = `https://auth.${session.domain}/oauth2/sign_out`;
  const stopPage = imp && session.listener === 'hub' ? peopleStopURL(session.people_url) : '';
  if (imp && stopPage) return <StopPageLink variant={variant} href={stopPage} target={imp.target} />;
  // The Hub without a Stop page to go to: the plain sign-out (the impersonation runs to its end).
  const stops = imp && session.listener !== 'hub';
  const label = stops ? 'Stop and sign out' : 'Sign out';
  // ...and says so, in the banner's words for the same case.
  const hint =
    imp && !stops ? `Signing in as ${imp.target} keeps running until it ends. Stop it on the people page.` : '';

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = e.currentTarget;
    addReferrerMeta();
    if (!stops) {
      f.submit();
      return;
    }
    setError('');
    const r = await stop();
    if (!r || r.outcome === 'signed-out') return;
    if (r.outcome === 'ended') {
      // A new attached form: this one may be gone (the menu closed while Stop ran).
      submitSignOut(action);
      return;
    }
    setError(`Couldn’t stop: ${r.reason}. Try again.`);
  }

  const alert =
    error && variant === 'button' ? (
      <p role="alert" className="py-1 text-sm text-danger-text">
        {error}
      </p>
    ) : null;

  const content = (
    <>
      <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </>
  );

  return (
    <form method="post" action={action} encType="text/plain" data-pn-signout="" onSubmit={(e) => void onSubmit(e)}>
      {variant === 'menuitem' ? (
        <DropdownMenuItem
          asChild
          disabled={busy}
          // Keep the menu (and this form) open: the click submits the form, and a failure shows here.
          onSelect={(e) => e.preventDefault()}
        >
          <button
            type="submit"
            id="pn-sign-out"
            className="flex w-full flex-wrap items-center gap-2 text-left"
            style={{ minHeight: 'var(--pc-touch)' }}
          >
            {content}
            {imp && stops && (
              <span className="ml-auto text-xs text-text-muted">ends signing in as {imp.target} first</span>
            )}
            {hint && (
              <span data-pn-signout-hint="" className="basis-full text-xs text-text-muted">
                {hint}
              </span>
            )}
            {/* A menu holds only items: the reason is part of this one. */}
            {error && (
              <span role="alert" className="basis-full text-sm text-danger-text">
                {error}
              </span>
            )}
          </button>
        </DropdownMenuItem>
      ) : (
        <button
          type="submit"
          id="pn-sign-out"
          disabled={busy}
          className={buttonClass}
          style={{ minHeight: 'var(--pc-touch)' }}
        >
          {content}
        </button>
      )}
      {hint && variant === 'button' && (
        <p data-pn-signout-hint="" className="py-1 text-sm text-text-muted">
          {hint}
        </p>
      )}
      {alert}
    </form>
  );
}
