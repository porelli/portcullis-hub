'use client';

/**
 * <AdminHint>: the built-in (bootstrap) admin can't use apps, as no group
 * can hold it (the old #admin-hint). The Hub tells the session; the page
 * never matches the name.
 */
import { useSession } from '@portcullis/ui';
import { peopleInviteHref } from '../../lib/apps/people';

export function AdminHint() {
  const { bootstrap_admin: bootstrap, people_url: peopleURL } = useSession();
  if (!bootstrap) return null;
  return (
    <div id="admin-hint" role="note" className="rounded border border-info/40 bg-info/10 px-3 py-2 text-sm">
      You’re signed in as the built-in admin, which can’t use apps.{' '}
      <a className="text-accent underline underline-offset-2" href={peopleInviteHref(peopleURL)}>
        Invite yourself as a person to use them.
      </a>
    </div>
  );
}
