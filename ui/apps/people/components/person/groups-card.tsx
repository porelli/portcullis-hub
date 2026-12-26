'use client';

/**
 * <GroupsCard>: the person's memberships (the mockup's groups_card), each
 * linking to its group page; administrators see how each is held. Add to
 * group… when can.add_to_group (memberships change on the group's page).
 */
import * as React from 'react';
import Link from 'next/link';
import { Plus, UsersRound, Zap } from 'lucide-react';
import { Badge, Button, Mono, groupHref, useDay } from '@portcullis/ui';
import { Locked } from './locked';
import { CORE_ADMIN_WHY } from './core-admin-note';
import type { PersonUser, Sections } from '../../lib/person/viewer';

export interface GroupsCardProps {
  user: PersonUser;
  sections: Sections;
  viewerAdmin: boolean;
  onAdd: () => void;
}

type Row = { group: string; how?: string; until?: string };

function rowsOf(user: PersonUser): Row[] {
  const ms = Array.isArray(user.memberships) ? user.memberships : [];
  if (ms.length) return ms.map((m) => ({ group: m.group, how: m.how, until: m.until }));
  return (user.groups || []).map((g) => ({ group: g }));
}

export function GroupsCard({ user, sections, viewerAdmin, onAdd }: GroupsCardProps) {
  const day = useDay();
  const rows = rowsOf(user);
  const core = user.protected === 'core-admin';
  return (
    <section
      id="pp-groups"
      aria-labelledby="pd-pp-groups-h"
      className="min-w-0 space-y-3 rounded-lg border border-border bg-surface p-4"
    >
      <h2 id="pd-pp-groups-h" className="flex items-center gap-2 text-lg font-semibold">
        <UsersRound className="size-4" aria-hidden="true" />
        Groups
      </h2>
      {rows.length === 0 ? (
        <p className="text-sm text-text-muted">No groups.</p>
      ) : (
        <ul className="pd-pp-groups divide-y divide-border">
          {rows.map((r) => (
            <li key={r.group} data-group={r.group} className="flex min-w-0 flex-wrap items-center gap-2 py-2 text-sm">
              <Link href={groupHref(r.group)} className="min-w-0 flex-1 break-all underline underline-offset-2">
                <Mono>{r.group}</Mono>
              </Link>
              {core ? <Badge variant="secondary">protected account</Badge> : viewerAdmin && <HowTag how={r.how} />}
              {r.until && <span className="text-text-muted">until {day(r.until)}</span>}
            </li>
          ))}
        </ul>
      )}
      {core && viewerAdmin ? (
        <div>
          <Button type="button" variant="outline" size="sm" disabled aria-describedby="pd-core-admin-why">
            <Plus className="size-4" aria-hidden="true" />
            Add to group…
          </Button>
          <Locked id="pd-core-admin-why">{CORE_ADMIN_WHY}</Locked>
        </div>
      ) : sections.addToGroup ? (
        <>
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              write
              data-act="add-to-group"
              data-user={user.username}
              onClick={onAdd}
            >
              <Plus className="size-4" aria-hidden="true" />
              Add to group…
            </Button>
          </div>
          <p className="text-sm text-text-muted">Memberships change on each group’s page.</p>
        </>
      ) : (
        !viewerAdmin && sections.edit && <p className="text-sm text-text-muted">Only an admin changes memberships.</p>
      )}
    </section>
  );
}

function HowTag({ how }: { how?: string }) {
  switch (how) {
    case 'manual':
      return <Badge variant="success">member</Badge>;
    case 'rule':
      return (
        <Badge variant="info">
          <Zap className="mr-1 size-3" aria-hidden="true" />
          matches the rule
        </Badge>
      );
    case 'exception':
      return <Badge variant="outline">added by hand</Badge>;
    default:
      return null;
  }
}
