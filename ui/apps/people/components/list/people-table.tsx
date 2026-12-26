'use client';

/**
 * <PeopleTable>: the People list's table (web/directory.js
 * renderPeopleTable; mockup people_table / people_cards). Columns Person,
 * one per field, Groups and, for administrators, Sign-in; below md one
 * card per person with every column in words. A click on the row or the
 * name opens the person's page. Marks are an icon plus a word, never
 * colour or a title alone; server text is text.
 */
import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { ColumnDef } from '@tanstack/react-table';
import { BadgeCheck, Hand, Hourglass, Zap } from 'lucide-react';
import { Badge, DataTable, Mono, cn, groupHref, personHref, useDay } from '@portcullis/ui';
import {
  EMAIL_WORDS,
  attrText,
  emailState,
  marks,
  signInWords,
  type ListField,
  type ListUser,
  type Mark,
  type SignInTone,
} from '../../lib/list';

export type PeopleTableProps = {
  users: ListUser[];
  fields: ListField[];
  admin: boolean;
  me: string;
  /** The search, for "Nobody matches “q”." */
  q?: string;
};

const MARK_ICON = { rule: Zap, hand: Hand, ends: Hourglass } as const;

/** A group with how the person is in it: an icon plus the words (sr-only beside the name). */
function MarkPill({ m }: { m: Mark }) {
  const Icon = m.kind === 'plain' ? null : MARK_ICON[m.kind];
  return (
    <Link
      href={groupHref(m.group)}
      data-mark={m.kind}
      className={cn(
        'inline-flex items-center gap-1 rounded border border-border px-2 py-0.5 text-xs hover:bg-surface-2',
        m.group === 'lldap_admin' && 'text-info-text'
      )}
    >
      {Icon ? <Icon className="h-3 w-3 shrink-0" aria-hidden="true" /> : null}
      <Mono className="text-xs">{m.group}</Mono>
      {m.words ? <span className="sr-only">{` (${m.words})`}</span> : null}
    </Link>
  );
}

function Marks({ u, admin }: { u: ListUser; admin: boolean }) {
  const day = useDay();
  const ms = marks(u, { admin, day: (iso) => day(iso) });
  if (!ms.length) return <span className="text-text-muted">—</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {ms.map((m) => (
        <MarkPill key={m.group} m={m} />
      ))}
    </div>
  );
}

function EmailBadge({ u }: { u: ListUser }) {
  const st = emailState(u);
  if (!st) return null;
  return (
    <Badge variant={st === 'verified' ? 'success' : 'warn'} data-email-state={st} className="gap-1">
      {st === 'verified' ? <BadgeCheck className="h-3 w-3" aria-hidden="true" /> : null}
      {EMAIL_WORDS[st]}
    </Badge>
  );
}

const TONE: Record<SignInTone, 'success' | 'warn' | 'danger' | 'secondary'> = {
  ok: 'success',
  warn: 'warn',
  bad: 'danger',
  muted: 'secondary',
};

function SignIn({ u }: { u: ListUser }) {
  return (
    <div className="flex flex-wrap gap-1">
      {signInWords(u).map((w, i) => (
        <Badge key={i} variant={TONE[w.tone]}>
          {w.text}
        </Badge>
      ))}
    </div>
  );
}

function Tags({ u, me }: { u: ListUser; me: string }) {
  return (
    <>
      {u.self || u.username === me ? (
        <Badge variant="info" className="ml-1">
          you
        </Badge>
      ) : null}
      {u.admin && u.protected !== 'service' ? (
        <Badge variant="info" className="ml-1">
          admin
        </Badge>
      ) : null}
    </>
  );
}

/** The name, linked to the person's page (data-act="open-user"). */
function NameLink({ u }: { u: ListUser }) {
  return (
    <Link
      href={personHref(u.username)}
      data-act="open-user"
      data-user={u.username}
      className="inline-flex min-h-[var(--pc-touch)] items-center font-mono text-accent underline-offset-2 hover:underline md:min-h-0"
    >
      {u.username}
    </Link>
  );
}

/** A field's value; a person field links to that person. */
function FieldValue({ u, f }: { u: ListUser; f: ListField }) {
  const vals = (u.attrs || {})[f.name] || [];
  if (!vals.length) return <span className="text-text-muted">—</span>;
  if (f.kind === 'person') {
    return (
      <span className="flex flex-wrap gap-x-2">
        {vals.map((v) => (
          <Link key={v} href={personHref(v)} className="font-mono text-accent underline-offset-2 hover:underline">
            {v}
          </Link>
        ))}
      </span>
    );
  }
  return <span>{attrText(u, f.name)}</span>;
}

function PersonCell({ u, me }: { u: ListUser; me: string }) {
  return (
    <div className="min-w-0">
      <NameLink u={u} />
      <Tags u={u} me={me} />
      {u.display_name ? <div className="text-sm">{u.display_name}</div> : null}
      <div className="flex flex-wrap items-center gap-1 text-xs text-text-muted">
        {u.email ? (
          <>
            <span className="break-all">{u.email}</span> <EmailBadge u={u} />
          </>
        ) : (
          'no email'
        )}
      </div>
    </div>
  );
}

/** Below md: one card per person, every column in words. */
function PersonCard({ u, fields, admin, me }: { u: ListUser; fields: ListField[]; admin: boolean; me: string }) {
  const details = fields
    .map((f) => {
      const t = attrText(u, f.name);
      return t ? `${f.label || f.name}: ${t}` : '';
    })
    .filter(Boolean);
  return (
    <div className="space-y-1 rounded border border-border bg-surface p-3">
      <PersonCell u={u} me={me} />
      <div className="text-sm">
        {details.length ? details.join(' · ') : <span className="text-text-muted">no details</span>}
      </div>
      <Marks u={u} admin={admin} />
      {admin ? <SignIn u={u} /> : null}
    </div>
  );
}

export function PeopleTable({ users, fields, admin, me, q = '' }: PeopleTableProps) {
  const router = useRouter();
  const columns = React.useMemo<ColumnDef<ListUser>[]>(() => {
    const cols: ColumnDef<ListUser>[] = [
      { id: 'person', header: 'Person', cell: ({ row }) => <PersonCell u={row.original} me={me} /> },
      ...fields.map((f): ColumnDef<ListUser> => ({
        id: `field:${f.name}`,
        header: f.label || f.name,
        cell: ({ row }) => <FieldValue u={row.original} f={f} />,
      })),
      { id: 'groups', header: 'Groups', cell: ({ row }) => <Marks u={row.original} admin={admin} /> },
    ];
    if (admin) cols.push({ id: 'signin', header: 'Sign-in', cell: ({ row }) => <SignIn u={row.original} /> });
    return cols;
  }, [fields, admin, me]);

  if (!users.length) {
    return (
      <p className="rounded border border-border p-4 text-sm text-text-muted" role="status">
        Nobody matches “{q.trim()}”.
      </p>
    );
  }

  // A click anywhere on the row opens the person (a link or a control in it keeps its own click).
  const onRow = (u: ListUser) => (e: React.MouseEvent<HTMLElement>) => {
    if (e.defaultPrevented || (e.target instanceof Element && e.target.closest('a, button, input'))) return;
    router.push(personHref(u.username));
  };

  return (
    <div className="pd-people-table min-w-0">
      <DataTable
        columns={columns}
        data={users}
        rowProps={(u) => ({ 'data-user': u.username, className: 'pd-row cursor-pointer', onClick: onRow(u) })}
        renderCard={(u) => <PersonCard u={u} fields={fields} admin={admin} me={me} />}
      />
    </div>
  );
}
