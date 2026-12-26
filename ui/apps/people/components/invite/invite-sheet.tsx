'use client';

/**
 * <InviteSheet pre? onClose> (web/directory.js openInvite, inviteFormHtml,
 * fillInvite, createUser; mockups invite-import.html "Invite someone"):
 * mounted while open, so closing it drops everything typed.
 *
 * - Username (#nu-username, focused), Email (#nu-email), Display name
 *   (#nu-display); pre (the ?action=new&… link) fills them in and ticks
 *   only the groups that grant no extra rights, with the "Filled in from a
 *   link" note.
 * - Administrators: <InviteGroups> and <InviteAdvanced>. Anyone else: no
 *   groups, and the note saying rule-based groups add them later.
 * - Create and invite (<Button write>): inviteProblem first, inline on its
 *   field, nothing sent; then POST /api/directory/users from this plain
 *   handler (never a useMutation: the answer's secret never enters the
 *   cache). A refusal with a field shows under that field, any other at
 *   the foot (role="alert"). Done: the toast, the secret handed to 9.0's
 *   shown-once flash for the person page, the list re-read, and the
 *   person's page opened.
 * - The password is cleared on pagehide (and dropped with the sheet).
 */
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { Info } from 'lucide-react';
import { ApiError, api, unwrap, type CreatedUser } from '@portcullis/api';
import {
  Button,
  Input,
  Label,
  PD_DIALOG_CLOSE,
  PD_DIALOG_TITLE_ID,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  cn,
  has,
  invalidateDirectory,
  personHref,
  putShownOnce,
  toast,
  useCanWrite,
  useMediaQuery,
  useRoles,
  useSession,
} from '@portcullis/ui';
import {
  EMPTY_FORM,
  inviteBody,
  inviteProblem,
  offeredGroups,
  type InviteForm,
  type InviteGroup,
  type InviteProblem,
  type Prefill,
} from '../../lib/invite';
import { InviteGroups } from './invite-groups';
import { InviteAdvanced } from './invite-advanced';
import { createdBox, createdNotes } from './created';

export const FROM_LINK =
  'Filled in from a link (an AI tool’s invite form). Check it before you create the account. Only groups that grant no extra rights can be ticked from a link.';

export type InviteSheetProps = {
  /** The groups of the administrator's directory view (none for anyone else). */
  groups: InviteGroup[];
  /** The directory's password_on: Advanced offers a password only while it is on. */
  passwordOn: boolean;
  pre?: Prefill;
  onClose: () => void;
};

/** The inputs a refusal's field lands under; anything else goes to the foot. */
const FIELD_INPUT: Record<string, string> = {
  username: 'nu-username',
  email: 'nu-email',
  display_name: 'nu-display',
  password: 'nu-password',
};

type Refusal = { field: string; text: string };

export function InviteSheet({ groups, passwordOn, pre, onClose }: InviteSheetProps) {
  const wide = useMediaQuery('(min-width: 768px)');
  const roles = useRoles();
  const session = useSession();
  const canWrite = useCanWrite();
  const router = useRouter();
  const qc = useQueryClient();
  const admin = roles.admin;
  const offered = React.useMemo(() => (admin ? offeredGroups(groups) : []), [admin, groups]);
  const [form, setForm] = React.useState<InviteForm>(() => ({
    ...EMPTY_FORM,
    username: pre?.username ?? '',
    email: pre?.email ?? '',
    display_name: pre?.display_name ?? '',
    groups: admin ? (pre?.groups ?? []).filter((g) => offered.some((o) => o.name === g)) : [],
  }));
  const [problem, setProblem] = React.useState<InviteProblem | null>(null);
  const [refusal, setRefusal] = React.useState<Refusal | null>(null);
  const [busy, setBusy] = React.useState(false);
  const formRef = React.useRef<HTMLFormElement>(null);

  const set = (patch: Partial<InviteForm>) => setForm((f) => ({ ...f, ...patch }));

  // A password typed here never outlives the page.
  React.useEffect(() => {
    const drop = () => setForm((f) => (f.password ? { ...f, password: '' } : f));
    window.addEventListener('pagehide', drop);
    return () => window.removeEventListener('pagehide', drop);
  }, []);

  const focusField = (field: string) => {
    const root = formRef.current;
    if (!root) return;
    const sel = field.startsWith('reason:')
      ? `[data-reason-for="${CSS.escape(field.slice('reason:'.length))}"]`
      : `#${FIELD_INPUT[field] ?? ''}`;
    const el = sel === '#' ? null : root.querySelector<HTMLElement>(sel);
    el?.focus();
  };

  const create = async () => {
    if (busy || !canWrite) return;
    const p = inviteProblem(form, offered);
    setRefusal(null);
    setProblem(p);
    if (p) {
      // After the alert is drawn.
      requestAnimationFrame(() => focusField(p.field));
      return;
    }
    const body = inviteBody(form, offered);
    const who = body.username;
    setBusy(true);
    let res: CreatedUser;
    try {
      res = await unwrap<CreatedUser>(await api.POST('/api/directory/users', { body }));
    } catch (err) {
      setBusy(false);
      const field = err instanceof ApiError && err.field && FIELD_INPUT[err.field] ? err.field : '';
      setRefusal({ field, text: err instanceof Error ? err.message : String(err) });
      if (field) requestAnimationFrame(() => focusField(field));
      return;
    }
    // The password the administrator typed is done with.
    set({ password: '' });
    toast.success(`${who} created`);
    const notes = createdNotes(res);
    const box = createdBox(
      res,
      who,
      body.onboarding === 'password' && body.require_passkey === true,
      session.time_zone
    );
    if (box) putShownOnce(who, notes.length ? { ...box, notes } : box);
    else if (notes.length) toast.warning(notes.join(' · '));
    void invalidateDirectory(qc);
    onClose();
    router.push(personHref(who));
  };

  const under = (field: string) => (refusal && refusal.field === field ? refusal.text : '');
  const fieldErr = (field: string) => (problem && problem.field === field ? problem.text : '') || under(field);

  return (
    <Sheet
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
    >
      <SheetContent
        side={wide ? 'right' : 'bottom'}
        closeProps={PD_DIALOG_CLOSE}
        aria-labelledby={PD_DIALOG_TITLE_ID}
        className={cn('flex flex-col gap-4 overflow-y-auto', wide ? 'w-full! sm:max-w-[560px]!' : 'h-dvh max-h-dvh')}
      >
        <SheetHeader className="pr-10 text-left">
          <SheetTitle id={PD_DIALOG_TITLE_ID}>Invite someone</SheetTitle>
          <SheetDescription>A new account and a one-time link</SheetDescription>
        </SheetHeader>
        {pre?.fromLink ? (
          <p role="note" className="flex items-start gap-2 rounded border border-border bg-surface-2 px-3 py-2 text-sm">
            <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{FROM_LINK}</span>
          </p>
        ) : null}
        <form
          ref={formRef}
          noValidate
          className="flex min-w-0 flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <TextField
            id="nu-username"
            label="Username"
            value={form.username}
            onChange={(v) => set({ username: v })}
            placeholder="lowercase, e.g. alice"
            autoFocus
            error={fieldErr('username')}
          />
          <TextField
            id="nu-email"
            label="Email"
            type="email"
            value={form.email}
            onChange={(v) => set({ email: v })}
            error={fieldErr('email')}
          />
          <TextField
            id="nu-display"
            label="Display name"
            value={form.display_name}
            onChange={(v) => set({ display_name: v })}
            error={fieldErr('display_name')}
          />
          {admin ? (
            <>
              <InviteGroups
                groups={offered}
                picked={form.groups}
                reasons={form.reasons}
                problem={problem}
                onPick={(g, on) =>
                  setForm((f) => ({
                    ...f,
                    groups: on ? [...f.groups.filter((x) => x !== g), g] : f.groups.filter((x) => x !== g),
                  }))
                }
                onReason={(g, v) => setForm((f) => ({ ...f, reasons: { ...f.reasons, [g]: v } }))}
              />
              <p className="text-sm text-text-muted">
                The new person gets a one-time invite link: they open it, register their security key, and they’re
                signed in. No password. Rule-based groups you don’t tick add them once their details match.
              </p>
              <InviteAdvanced
                passwordOn={passwordOn}
                form={form}
                problem={problem ?? (refusal?.field === 'password' ? refusal : null)}
                set={set}
              />
            </>
          ) : (
            <p className="text-sm text-text-muted">
              The new person gets a one-time invite link and no groups. Rule-based groups add them once their details
              match{has(roles, 'edit_details') ? ' (fill them in after the invite).' : '.'}
            </p>
          )}
          {refusal && !refusal.field ? (
            <p role="alert" className="text-sm text-danger-text">
              {refusal.text}
            </p>
          ) : null}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" write data-act="invite-create" disabled={busy}>
              {busy ? 'Creating…' : 'Create and invite'}
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}

function TextField({
  id,
  label,
  value,
  onChange,
  type = 'text',
  placeholder,
  autoFocus,
  error,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  placeholder?: string;
  autoFocus?: boolean;
  error: string;
}) {
  return (
    <div>
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type={type}
        className="mt-1"
        autoComplete="off"
        placeholder={placeholder}
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-err` : undefined}
      />
      {error ? (
        <p id={`${id}-err`} role="alert" className="mt-1 text-sm text-danger-text">
          {error}
        </p>
      ) : null}
    </div>
  );
}
