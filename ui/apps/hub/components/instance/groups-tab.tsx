'use client';

/**
 * <GroupsTab inst>: the instance's users and admins groups, who is in
 * them, their rule and kind, and a link to each group's page on
 * people.<domain> (the old renderGroupsTab, instance-tabs.html's Groups
 * frames). A missing group of the instance's own offers Create missing
 * groups; a bound (existing) group is never re-created. The directory is
 * read once (GET /api/directory); when it can't be read, the warning says
 * why and who is in the groups isn't shown.
 */
import * as React from 'react';
import type { DirectoryGroup, DirectoryView, InstanceView } from '@portcullis/api';
import { Badge, Button, Mono, Skeleton, toast, useSession } from '@portcullis/ui';
import { useCreateMissingGroups, useDirectory } from '../../lib/apps/queries';
import { namesLine } from '../../lib/apps/model';
import { peopleGroupHref } from '../../lib/apps/people';
import { outcome } from '../apps/missing-groups-alert';

/** The mockup's names line holds twelve first names. */
const NAMES_MAX = 12;

/** The group's kind word (the old groupKind; "manual" is "added by hand" since the people rework). */
export function groupKind(g: DirectoryGroup): string {
  return g.builtin ? 'built-in' : g.rule ? 'rule-based' : 'added by hand';
}

/**
 * name in the directory: the group, null when it doesn't exist, undefined
 * when the directory can't be read (the old dirGroup).
 */
function dirGroup(d: DirectoryView | null | undefined, failed: boolean, name: string): DirectoryGroup | null | undefined {
  if (!d || d.available === false || failed) return undefined;
  return (d.groups || []).find((g) => g.name === name) || null;
}

interface CardProps {
  inst: InstanceView;
  title: string;
  role: 'users' | 'admins';
  group: string;
  what: string;
  grp: DirectoryGroup | null | undefined;
  directory: DirectoryView | null | undefined;
}

function GroupCard({ inst, title, role, group, what, grp, directory }: CardProps) {
  const { people_url: peopleURL } = useSession();
  const create = useCreateMissingGroups();
  const [problem, setProblem] = React.useState('');
  const headingId = React.useId();
  const bound = inst.groups_mode === 'existing';

  const run = async () => {
    setProblem('');
    try {
      const { made, problems } = outcome(await create.mutateAsync(inst.id));
      const said = made.length ? 'Created ' + made.join(', ') : 'No group created';
      if (problems.length) setProblem(said + ' — ' + problems.join('; '));
      else toast.success(said);
    } catch (err) {
      setProblem((err as Error).message || 'Failed');
    }
  };

  let body: React.ReactNode;
  if (grp === undefined) {
    body = <p className="text-sm">{what}.</p>;
  } else if (grp === null) {
    body = (
      <>
        <p className="text-sm text-danger-text">
          {"This group doesn't exist" + (role === 'users' ? ': nobody can sign in to this app.' : '.')}
        </p>
        {bound && (
          <p className="text-sm">The Hub never re-creates a group an instance was bound to: create it again on People.</p>
        )}
      </>
    );
  } else {
    const m = grp.members || [];
    body = (
      <>
        <p className="text-sm">
          {what} · {m.length} {m.length === 1 ? 'person' : 'people'}
          {grp.rule && (
            <>
              {' · rule: '}
              <Mono className="text-xs">{grp.rule.text}</Mono>
            </>
          )}
        </p>
        <p className="break-words rounded-md bg-surface-2 px-3 py-2 text-sm">
          {m.length ? (
            namesLine(m, (directory && directory.users) || [], NAMES_MAX)
          ) : (
            <span className="text-text-muted">Nobody yet.</span>
          )}
        </p>
      </>
    );
  }

  return (
    <section
      aria-labelledby={headingId}
      data-grp-card={role}
      className="min-w-0 space-y-3 rounded-lg border border-border bg-surface p-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 id={headingId} className="min-w-0 break-words text-base font-semibold">
          {title} · <Mono className="text-sm">{group}</Mono>
        </h2>
        {grp && <Badge variant="secondary">{groupKind(grp)}</Badge>}
        {bound && <Badge variant="info">existing group</Badge>}
      </div>
      {body}
      <div className="flex flex-wrap items-center gap-2">
        {grp === null && !bound && (
          <Button
            write
            type="button"
            size="sm"
            data-pg-create-groups={inst.id}
            disabled={create.isPending}
            onClick={() => void run()}
          >
            Create missing groups
          </Button>
        )}
        <Button asChild variant="outline" size="sm">
          <a href={peopleGroupHref(peopleURL, group)} target="_blank" rel="noopener">
            Manage on People ↗
          </a>
        </Button>
      </div>
      {problem && (
        <p role="alert" className="text-sm text-danger-text">
          {problem}
        </p>
      )}
    </section>
  );
}

export function GroupsTab({ inst }: { inst: InstanceView }) {
  const { data: directory, error, isPending } = useDirectory();
  if (isPending) return <Skeleton className="h-32" />;

  const failed = !!error;
  const unreadable = dirGroup(directory, failed, '') === undefined;
  const why = error ? error.message : directory && directory.reason ? directory.reason : '';
  const bound = inst.groups_mode === 'existing';
  const cards = (
    [
      ['Users', 'users', inst.access_group, 'Who can use it'],
      ['Admins', 'admins', inst.admin_group, 'Who administers it'],
    ] as const
  ).filter((r) => r[2]);

  return (
    <div className="space-y-3">
      {unreadable && (
        <p role="status" className="rounded-md border border-warn/60 px-3 py-2 text-sm text-warn-text">
          {"The people directory can't be read right now" + (why ? ': ' + why : '') + ". Who is in the groups isn't shown."}
        </p>
      )}
      {cards.length ? (
        <div className="grid gap-3">
          {cards.map(([title, role, group, what]) => (
            <GroupCard
              key={role}
              inst={inst}
              title={title}
              role={role}
              group={group!}
              what={what}
              grp={dirGroup(directory, failed, group!)}
              directory={directory}
            />
          ))}
        </div>
      ) : (
        <p className="text-sm text-text-muted">
          This app has no users or admins group: Portcullis lets anyone signed in reach it.
        </p>
      )}
      <p className="text-sm text-text-muted">
        {(bound
          ? "This instance uses existing groups, chosen when it was created. That can't change: create a new instance and restore a backup into it. Deleting the instance never deletes them."
          : 'These groups were created for this instance; deleting it deletes them too (kept, with a warning, if anything else uses them).') +
          ' People and groups are managed on People.'}
      </p>
    </div>
  );
}
