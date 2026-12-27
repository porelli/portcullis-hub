'use client';

/**
 * <PersonHeader>: the mockup's phead. Initials, the display name with its
 * tags (you, administrator, bootstrap admin), the meta line and Edit
 * details… when the viewer may edit.
 */
import * as React from 'react';
import { Pencil } from 'lucide-react';
import { Badge, Button, Mono, useDay } from '@portcullis/ui';
import type { PersonUser } from '../../lib/person/viewer';

export interface PersonHeaderProps {
  user: PersonUser;
  me: string;
  canEdit: boolean;
  onEdit: () => void;
}

/** Up to two initials from the display name (else the username). */
export function initialsOf(user: { username: string; display_name?: string }): string {
  const words = (user.display_name || user.username)
    .trim()
    .split(/[\s._-]+/)
    .filter(Boolean);
  const first = words[0] || '?';
  const last = words[words.length - 1] || '';
  const s = words.length > 1 ? first.slice(0, 1) + last.slice(0, 1) : first.slice(0, 1);
  return s.toUpperCase();
}

export function PersonHeader({ user, me, canEdit, onEdit }: PersonHeaderProps) {
  const day = useDay();
  const core = user.protected === 'core-admin';
  const by = user.created_by
    ? me && user.created_by.toLowerCase() === me.toLowerCase()
      ? 'you'
      : user.created_by
    : '';
  return (
    <div className="flex min-w-0 flex-wrap items-start gap-3.5">
      <div
        aria-hidden="true"
        className="flex size-12 flex-none items-center justify-center rounded-full border border-border bg-surface-2 text-lg font-semibold"
      >
        {initialsOf(user)}
      </div>
      <div className="min-w-0 flex-1">
        <h1 className="flex min-w-0 flex-wrap items-center gap-2 text-xl font-semibold">
          <span className="min-w-0 break-words">{user.display_name || user.username}</span>
          {user.self && <Badge variant="info">you</Badge>}
          {core && <Badge variant="secondary">bootstrap admin (server-managed)</Badge>}
          {user.admin && <Badge variant="info">administrator</Badge>}
        </h1>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm text-text-muted">
          <Mono>{user.username}</Mono>
          {core ? (
            <span>· managed from the server</span>
          ) : (
            <>
              {user.created && <span>· since {day(user.created)}</span>}
              {by && <span>· account created by {by}</span>}
            </>
          )}
        </p>
      </div>
      {canEdit && (
        <div className="flex flex-wrap gap-2 max-md:w-full">
          <Button
            type="button"
            variant="outline"
            write
            data-act="edit-details"
            data-user={user.username}
            onClick={onEdit}
            className="max-md:flex-1"
          >
            <Pencil className="size-4" aria-hidden="true" />
            Edit details…
          </Button>
        </div>
      )}
    </div>
  );
}
