'use client';

/**
 * <DetailsCard>: the directory's fields with a value (a person field links
 * to that person's page when they are in the directory) and the email
 * line (the mockup's details). Every value is text.
 */
import * as React from 'react';
import Link from 'next/link';
import { Mono, personHref } from '@portcullis/ui';
import { EmailLine } from './email-line';
import { Locked } from './locked';
import type { PersonField as DirectoryField, PersonUser, Sections } from '../../lib/person/viewer';

export interface DetailsCardProps {
  user: PersonUser;
  fields: readonly DirectoryField[];
  /** The directory's usernames (a person field's value links only to one of them). */
  people: ReadonlySet<string>;
  sections: Sections;
  self: boolean;
  /** The viewer is an administrator (an admin-only field is theirs to change). */
  viewerAdmin: boolean;
}

export function DetailsCard({ user, fields, people, sections, self, viewerAdmin }: DetailsCardProps) {
  const attrs = (user.attrs || {}) as Record<string, string[] | undefined>;
  const shown = (fields || []).filter((f) => (attrs[f.name] || []).length > 0);
  return (
    <section id="pp-details" aria-label="Details" className="min-w-0 rounded-lg border border-border bg-surface p-4">
      <dl className="grid min-w-0 grid-cols-1 gap-x-4 gap-y-2 text-sm sm:grid-cols-[minmax(8rem,auto)_1fr]">
        {shown.map((f) => (
          <React.Fragment key={f.name}>
            <dt className="text-text-muted">{f.label || f.name}</dt>
            <dd className="min-w-0 break-words" data-field-value={f.name}>
              <FieldValue kind={f.kind} values={attrs[f.name] || []} people={people} />
              {f.admin_only && !viewerAdmin && sections.edit && (
                <Locked className="ml-1.5 mt-0 inline-flex">admin-only field</Locked>
              )}
            </dd>
          </React.Fragment>
        ))}
        {!shown.length && (
          <>
            <dt className="text-text-muted">Details</dt>
            <dd className="text-text-muted">No details yet.</dd>
          </>
        )}
        {user.email ? (
          <>
            <dt className="text-text-muted">Email</dt>
            <dd className="min-w-0">
              <EmailLine user={user} self={self} markVerified={sections.markVerified} />
            </dd>
          </>
        ) : null}
      </dl>
      {sections.lockedReason && <Locked className="mt-3">{sections.lockedReason}</Locked>}
    </section>
  );
}

function FieldValue({
  kind,
  values,
  people,
}: {
  kind: string;
  values: readonly string[];
  people: ReadonlySet<string>;
}) {
  return (
    <>
      {values.map((v, i) => (
        <React.Fragment key={v + i}>
          {i ? ', ' : ''}
          {kind === 'person' && people.has(v) ? (
            <Link href={personHref(v)} className="underline underline-offset-2">
              <Mono>{v}</Mono>
            </Link>
          ) : (
            v
          )}
        </React.Fragment>
      ))}
    </>
  );
}
