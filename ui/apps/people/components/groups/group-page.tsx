'use client';

/**
 * <GroupPage>: one group on people.<domain> (/groups/?name=; the old
 * groupPageHtml): the header with what it gives, the rule (and the
 * any-field switch), the notes, People with Add people, then for
 * administrators Mail list, History and Used by.
 */
import * as React from 'react';
import Link from 'next/link';
import { Pause, TriangleAlert } from 'lucide-react';
import { Badge, Mono, useDay, useRoles, type AnyDirectoryView } from '@portcullis/ui';
import { DirHistory } from '../history/dir-history';
import { groupRows, lc, type DirGroup, type DirLike } from '../../lib/groups/rows';
import { appNames, GivesAccess, KindTag } from './parts';
import { PeopleCard } from './people-card';
import { AddPeople } from './add-people';
import { AnyFieldSwitch } from './any-field-switch';
import { UsesCard } from './uses-card';
import { MailListCard } from './mail-list-card';
import { GroupNoteProvider, useGroupNote } from './use-group-act';
import { RuleActions } from './rule-actions';

export const SUSPENDED_LINE = 'Its rule uses a field that isn’t admin-only: only people added by hand are in.';

export function GroupPage({ name, dir, pick }: { name: string; dir: AnyDirectoryView; pick?: string | null }) {
  const g = ((dir.groups || []) as DirGroup[]).find((x) => lc(x.name) === lc(name));
  const crumb = (
    <nav aria-label="Breadcrumb" className="text-sm text-text-muted">
      <Link href="/groups/" data-act="groups-list" className="underline underline-offset-2">
        Groups
      </Link>{' '}
      › <Mono>{g ? g.name : name}</Mono>
    </nav>
  );
  if (!g) {
    return (
      <div className="space-y-4">
        {crumb}
        <p className="text-sm">
          There is no group named <Mono>{name}</Mono>.
        </p>
        <Link href="/groups/" data-act="groups-list" className="underline underline-offset-2">
          Back to Groups
        </Link>
      </div>
    );
  }
  return (
    <GroupNoteProvider>
      <GroupView g={g} dir={dir} crumb={crumb} pick={pick} />
    </GroupNoteProvider>
  );
}

function GroupView({
  g,
  dir,
  crumb,
  pick,
}: {
  g: DirGroup;
  dir: AnyDirectoryView;
  crumb: React.ReactNode;
  pick?: string | null;
}) {
  const roles = useRoles();
  const admin = roles.admin;
  const day = useDay();
  const { note } = useGroupNote();
  const like = dir as unknown as DirLike;
  const names = React.useMemo(() => appNames(dir as { suggestions?: { app: string; app_name: string }[] }), [dir]);
  const rows = React.useMemo(() => groupRows(g, like, admin, day), [g, like, admin, day]);
  const permissions = (dir as { permissions?: Record<string, string> }).permissions;
  const manual = !g.rule && !g.builtin;

  return (
    <div className="min-w-0 space-y-4" data-group-page={g.name}>
      {crumb}
      <header className="flex min-w-0 flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold [overflow-wrap:anywhere]">
            <Mono>{g.name}</Mono>
            <KindTag g={g} />
            {g.admin ? <Badge variant="warn">administrator group</Badge> : null}
          </h1>
          <p className="text-sm text-text-muted [overflow-wrap:anywhere]">
            Gives access to <GivesAccess g={g} admin={admin} names={names} permissions={permissions} />
            {manual ? ' · people are added and removed here' : null}
          </p>
        </div>
        {admin ? <RuleActions g={g} dir={dir} /> : null}
      </header>

      {g.rule ? (
        <section aria-label="Rule" className="min-w-0 space-y-3 rounded-lg border border-border bg-surface p-4">
          <div className="pd-gp-rule flex min-w-0 flex-wrap items-center gap-2">
            <span className="text-sm text-text-muted">Rule</span>
            <code className="min-w-0 rounded bg-surface-2 px-2 py-1 font-mono text-sm [overflow-wrap:anywhere]">
              {g.rule.text}
            </code>
            {g.rule_suspended ? (
              <Badge variant="danger" className="gap-1">
                <Pause className="size-3.5" aria-hidden="true" />
                suspended
              </Badge>
            ) : null}
          </div>
          {g.rule_suspended ? (
            <p className="flex items-start gap-2 text-sm text-warn-text">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              {SUSPENDED_LINE}
            </p>
          ) : null}
          {admin ? <AnyFieldSwitch g={g} dir={like} /> : null}
        </section>
      ) : null}

      {g.adds_blocked ? (
        <p role="note" className="rounded-md border border-warn bg-surface-2 p-3 text-sm text-warn-text">
          {g.adds_blocked}
        </p>
      ) : null}
      {note ? (
        <p
          role="status"
          data-gp-applied=""
          className={
            note.tone === 'warn'
              ? 'rounded-md border border-warn bg-surface-2 p-3 text-sm text-warn-text'
              : 'rounded-md border border-info bg-surface-2 p-3 text-sm text-info-text'
          }
        >
          {note.text}
        </p>
      ) : null}

      <PeopleCard g={g} rows={rows} admin={admin} dir={like} names={names}>
        {admin ? <AddPeople g={g} dir={like} initial={pick} /> : null}
      </PeopleCard>

      {admin ? (
        <>
          <MailListCard group={g.name} />
          <div className="grid min-w-0 gap-4 lg:grid-cols-2">
            <GroupHistory group={g.name} />
            <UsesCard g={g} />
          </div>
        </>
      ) : null}
    </div>
  );
}

function GroupHistory({ group }: { group: string }) {
  const scope = React.useMemo(() => ({ group }), [group]);
  return (
    <DirHistory
      scope={scope}
      headingId="pd-gp-hist-h"
      title="History"
      sub={`Changes to ${group} and its members, newest first (the audit log).`}
    />
  );
}
