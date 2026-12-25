'use client';

/**
 * The Sign-in section (Plan 7a; the contract is in ../sections.tsx). Old
 * mount root: #signin-root.
 *
 * Inside #signin-root, in order: the sr-only h2 "Sign-in" (the frame has
 * none), <JumpLinks> to the five cards (Methods #methods, Limits
 * #si-limits, Templates #templates, Core pages #core-pages, Signing in as
 * someone else #impersonation), the last change's notes
 * (data-signin-notes, each an amber note), the FIDO list's mds_warning
 * (data-signin-mds, amber, ending "Doctor →"), then the five cards.
 *
 * Each card loads and fails on its own: the four that live on GET
 * /api/signin share its read (a failure shows "Settings → Sign-in
 * couldn't be loaded: <status> <message>." with Try again in their
 * place), and the impersonation card reads GET /api/impersonations on its
 * own, outside that gate. The status line is signinStatus(view, imp, now),
 * now ticking once a minute (the minutes left of a running
 * impersonation); the card gets the same now, so its badges agree. The err slots start empty on each visit.
 */
import * as React from 'react';
import Link from 'next/link';
import { QueryClientContext, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import { ApiError, type SignInTemplateView } from '@portcullis/api';
import { Button, Skeleton } from '@portcullis/ui';
import type { SectionProps } from '../sections';
import { JumpLinks, type JumpItem } from '../jump-links';
import { useSectionStatus } from '../section-status';
import { MethodsCard } from '../signin/methods-card';
import { LimitsCard } from '../signin/limits-card';
import { TemplatesCard } from '../signin/templates-card';
import { CorePagesCard } from '../signin/core-pages-card';
import { TemplateEditorSheet } from '../signin/template-editor-sheet';
import { ImpersonationCard } from '../signin/impersonation-card';
import { signinStatus, templateById } from '../../../lib/hub-settings/signin/model';
import { useImpersonations, useSignIn, useSignInNotes } from '../../../lib/hub-settings/signin/queries';
import { clearSignInErrs } from '../../../lib/hub-settings/signin/guarded';

export const SIGNIN_JUMPS: readonly JumpItem[] = [
  { id: 'methods', label: 'Methods' },
  { id: 'si-limits', label: 'Limits' },
  { id: 'templates', label: 'Templates' },
  { id: 'core-pages', label: 'Core pages' },
  { id: 'impersonation', label: 'Signing in as someone else' },
];

export const DOCTOR_HREF = '/doctor/';

/** What the template editor opens on (Task 5): a saved template, or a new one. */
export type EditorTarget = { id: string; isNew?: undefined } | { id?: undefined; isNew: true };

/** An amber note (the mockups' note warn). */
function WarnNote({ children, ...rest }: { children: React.ReactNode } & Record<`data-${string}`, string>) {
  return (
    <div {...rest} className="flex gap-2 rounded-md border border-warn/60 bg-warn/10 px-3 py-2 text-sm text-text">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden="true" />
      <div className="min-w-0 break-words">{children}</div>
    </div>
  );
}

function LoadError({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const message = (error.message || 'failed').trim().replace(/\.+$/, '');
  const status = error instanceof ApiError && error.status ? `${error.status} ` : '';
  return (
    <div
      role="alert"
      data-signin-load-error=""
      className="flex flex-wrap items-center gap-2 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm"
    >
      <span className="min-w-0 break-words">
        Settings → Sign-in couldn&apos;t be loaded: {status}
        {message}.
      </span>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

/** Date.now(), again once a minute. */
function useMinuteNow(): number {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/**
 * The section. Outside a QueryClientProvider (7.0's registry test mounts
 * each section bare, to check its roots) it renders only its empty old
 * root: the app always has the provider.
 */
export function SigninSection(props: SectionProps) {
  const qc = React.useContext(QueryClientContext);
  if (!qc) return <div id="signin-root" />;
  return <SigninBody {...props} />;
}

function SigninBody(_props: SectionProps) {
  const qc = useQueryClient();
  const signin = useSignIn();
  const imp = useImpersonations();
  const notes = useSignInNotes();
  const now = useMinuteNow();
  const view = signin.data;

  // The template editor's target: an id (Edit…) or a new one (New
  // template…); the sheet is open while it is set.
  const [editor, setEditor] = React.useState<EditorTarget | null>(null);
  const onEdit = React.useCallback((id: string) => setEditor({ id }), []);
  const onNew = React.useCallback(() => setEditor({ isNew: true }), []);
  const onCloseEditor = React.useCallback(() => setEditor(null), []);
  // The edited template as last seen: a view read again without it
  // (deleted elsewhere) keeps the sheet open on it, the draft kept.
  const found = view && editor && !editor.isNew ? templateById(view, editor.id) : undefined;
  const [seen, setSeen] = React.useState<SignInTemplateView | undefined>(undefined);
  if (found && found !== seen) setSeen(found);
  const editing = found ?? (editor && !editor.isNew && seen && seen.id === editor.id ? seen : undefined);

  // A fresh visit: no refusal from the last one.
  React.useEffect(() => clearSignInErrs(qc), [qc]);

  useSectionStatus(view ? signinStatus(view, imp.data, now) : undefined);

  return (
    <div id="signin-root" className="min-w-0 space-y-4">
      <h2 className="sr-only">Sign-in</h2>
      <JumpLinks items={SIGNIN_JUMPS} />
      <div data-signin-notes="" className="space-y-2">
        {notes.map((n, i) => (
          <WarnNote key={i}>{n}</WarnNote>
        ))}
      </div>
      {view?.mds_warning ? (
        <WarnNote data-signin-mds="">
          {view.mds_warning}{' '}
          <Link href={DOCTOR_HREF} className="font-medium underline underline-offset-2">
            Doctor →
          </Link>
        </WarnNote>
      ) : null}

      {view ? (
        <>
          <MethodsCard view={view} />
          <LimitsCard view={view} />
          <TemplatesCard view={view} onEdit={onEdit} onNew={onNew} />
          {editor && (editor.isNew || editing) ? (
            <TemplateEditorSheet key={editor.isNew ? 'new' : 'edit:' + editor.id} template={editing} onClose={onCloseEditor} />
          ) : null}
          <CorePagesCard view={view} />
        </>
      ) : signin.error ? (
        <LoadError error={signin.error} onRetry={() => void signin.refetch()} />
      ) : (
        <Skeleton data-signin-loading="" className="h-48 w-full" />
      )}

      {/* Outside the GET /api/signin gate: it reads useImpersonations() itself. */}
      <ImpersonationCard now={now} />
    </div>
  );
}
