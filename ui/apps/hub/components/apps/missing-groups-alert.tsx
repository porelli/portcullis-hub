'use client';

/**
 * <MissingGroupsAlert>: enabled apps whose access or admin group isn't in
 * LLDAP, so nobody can sign in to them (the old renderMissingGroups). One
 * click creates an instance's own groups as the signed-in admin (audited);
 * other names (shared groups) are only listed. Each name links to its
 * group page on people.<domain>.
 */
import * as React from 'react';
import Link from 'next/link';
import type { MissingGroupsCreated } from '@portcullis/api';
import { X } from 'lucide-react';
import { Button, Mono, cn, toast, useSession } from '@portcullis/ui';
import { useCreateMissingGroups, useMissingGroups } from '../../lib/apps/queries';
import { instanceHref } from '../../lib/updates/format';
import { peopleGroupHref } from '../../lib/apps/people';

const LINK = 'text-accent underline-offset-2 hover:underline';

function GroupLinks({ groups, peopleURL }: { groups: string[]; peopleURL: string }) {
  return (
    <>
      {groups.map((g, n) => (
        <React.Fragment key={g}>
          {n > 0 && ', '}
          <a className={LINK} href={peopleGroupHref(peopleURL, g)}>
            <Mono>{g}</Mono>
          </a>
        </React.Fragment>
      ))}
    </>
  );
}

/** The groups created, and each instance's error and warnings (also the Groups tab's). */
export function outcome(res: MissingGroupsCreated): { made: string[]; problems: string[] } {
  const made: string[] = [];
  const problems: string[] = [];
  for (const r of res.results || []) {
    made.push(...(r.created || []));
    if (r.error) problems.push(r.instance + ': ' + r.error);
    problems.push(...(r.warnings || []));
  }
  return { made, problems };
}

export function MissingGroupsAlert() {
  const { data: report } = useMissingGroups();
  const { people_url: peopleURL } = useSession();
  const create = useCreateMissingGroups();
  // The pressed button ("" = Create missing groups).
  const [pressed, setPressed] = React.useState<string | null>(null);
  // The last create's problems (alert) or "No group created" (status). Kept
  // here, so the box stays when the refetch lists nothing any more, until
  // dismissed or the next create.
  const [message, setMessage] = React.useState<{ text: string; problem: boolean } | null>(null);

  const items = (report && report.instances) || [];
  if (!items.length && !message) return null;
  const creatable = items.some((m) => (m.creatable || []).length);

  const run = async (id: string) => {
    setPressed(id);
    setMessage(null);
    try {
      const { made, problems } = outcome(await create.mutateAsync(id || undefined));
      if (problems.length) {
        setMessage({
          text: (made.length ? 'Created ' + made.join(', ') : 'No group created') + ' — ' + problems.join('; '),
          problem: true,
        });
      } else if (made.length) {
        toast.success('Groups created');
      } else {
        setMessage({ text: 'No group created', problem: false });
      }
    } catch (err) {
      setMessage({ text: (err as Error).message || 'Failed', problem: true });
    } finally {
      setPressed(null);
    }
  };

  return (
    <div id="missing-groups" className="space-y-3 rounded border border-danger/40 bg-danger/10 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <p className="flex-1 font-medium">Missing groups · nobody can sign in to these apps</p>
        {creatable && (
          <Button write size="sm" data-create-groups="" disabled={pressed !== null} onClick={() => void run('')}>
            Create missing groups
          </Button>
        )}
      </div>
      {message && (
        <div className="flex flex-wrap items-center gap-2">
          <p
            role={message.problem ? 'alert' : 'status'}
            data-create-groups-message=""
            className={cn('flex-1', message.problem ? 'text-danger-text' : 'text-text-muted')}
          >
            {message.text}
          </p>
          <Button
            variant="ghost"
            size="sm"
            style={{ minWidth: 'var(--pc-touch)' }}
            aria-label="Dismiss the message"
            onClick={() => setMessage(null)}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      )}
      {items.map((m) => {
        const mine = m.creatable || [];
        const other = m.other || [];
        return (
          <div key={m.instance} data-missing-item={m.instance} className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Link className={LINK} href={instanceHref(m.instance)}>
              <Mono>{m.instance}</Mono>
            </Link>{' '}
            <span className="flex-1">
              {mine.length > 0 && (
                <>
                  missing: <GroupLinks groups={mine} peopleURL={peopleURL} />
                </>
              )}
              {other.length > 0 && (
                <>
                  {mine.length > 0 && ' · '}
                  missing (create on the{' '}
                  <a className={LINK} href={peopleGroupHref(peopleURL)}>
                    people page
                  </a>
                  ): <GroupLinks groups={other} peopleURL={peopleURL} />
                </>
              )}
            </span>
            {mine.length > 0 && (
              <Button
                write
                size="sm"
                variant="outline"
                data-create-groups={m.instance}
                disabled={pressed !== null}
                onClick={() => void run(m.instance)}
              >
                Create
              </Button>
            )}
          </div>
        );
      })}
    </div>
  );
}
