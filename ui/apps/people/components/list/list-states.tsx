'use client';

/**
 * The People list's other states (web/directory.js load / showOff /
 * renderAll's warnings; mockup people.py build): the directory off (any
 * role; the reason as text; it tries again every 30 s while the page is
 * visible, the list's only poll), the empty directory, the loading rows,
 * and the three overview warnings.
 */
import * as React from 'react';
import { RefreshCw, TriangleAlert, UserPlus, Users } from 'lucide-react';
import { Button, EmptyState, Skeleton, useDocumentVisible } from '@portcullis/ui';

export const OFF_RETRY_MS = 30_000;

/** The directory is off: the reason, a 30 s retry while visible, and Try again. */
export function DirectoryOff({ reason, retry }: { reason: string; retry: () => void }) {
  const visible = useDocumentVisible();
  const retryRef = React.useRef(retry);
  React.useLayoutEffect(() => {
    retryRef.current = retry;
  }, [retry]);
  React.useEffect(() => {
    if (!visible) return;
    const t = setInterval(() => retryRef.current(), OFF_RETRY_MS);
    return () => clearInterval(t);
  }, [visible]);
  return (
    <div className="pd-off rounded border border-border bg-surface p-6 text-center">
      <TriangleAlert className="mx-auto mb-2 h-6 w-6 text-warn-text" aria-hidden="true" />
      <h2 className="text-lg font-semibold">The directory is temporarily unavailable</h2>
      <p className="mt-1 text-sm">
        {reason ? (
          <>
            <code className="break-all">{reason}</code>{' '}
          </>
        ) : null}
        This page tries again in 30 s.
      </p>
      <Button variant="outline" className="mt-3" onClick={retry}>
        <RefreshCw className="h-4 w-4" aria-hidden="true" />
        Try again
      </Button>
    </div>
  );
}

/** Nobody in the directory yet; Invite for those who may. */
export function DirectoryEmpty({ onInvite }: { onInvite?: () => void }) {
  return (
    <EmptyState
      title="No people yet"
      description="Invite the first person: they get a one-time link and register a passkey."
      headingLevel={2}
    >
      <Users className="mx-auto h-6 w-6 text-text-muted" aria-hidden="true" />
      {onInvite ? (
        <Button write className="mt-3" data-act="invite-open" onClick={onInvite}>
          <UserPlus className="h-4 w-4" aria-hidden="true" />
          Invite
        </Button>
      ) : null}
    </EmptyState>
  );
}

export function ListLoading() {
  return (
    <div className="space-y-2" aria-busy="true" aria-label="Loading people">
      {[0, 1, 2, 3].map((i) => (
        <Skeleton key={i} className="h-12 w-full" />
      ))}
    </div>
  );
}

export type Warnings = { keycloak_error?: string; invites_error?: string; fields_error?: string };

function Warn({ children }: { children: React.ReactNode }) {
  return (
    <p
      role="note"
      className="flex items-start gap-2 rounded border border-warn bg-warn/10 px-3 py-2 text-sm text-warn-text"
    >
      <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">{children}</span>
    </p>
  );
}

/** The overview's warnings, the server's detail in <code>; Keycloak's for administrators only. */
export function ListWarnings({ w, admin }: { w: Warnings; admin: boolean }) {
  const kc = admin ? w.keycloak_error : '';
  if (!kc && !w.invites_error && !w.fields_error) return null;
  return (
    <div className="pd-warnings mb-3 space-y-2">
      {kc ? (
        <Warn>
          Keycloak status unavailable: <code>{kc}</code>. The Sign-in column shows “unknown” until it answers.
        </Warn>
      ) : null}
      {w.invites_error ? (
        <Warn>
          Invite links unavailable (<code>{w.invites_error}</code>). New people need the password option in Invite →
          Advanced.
        </Warn>
      ) : null}
      {w.fields_error ? (
        <Warn>
          Custom fields unavailable: <code>{w.fields_error}</code>. Their columns are hidden.
        </Warn>
      ) : null}
    </div>
  );
}
