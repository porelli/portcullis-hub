'use client';

/**
 * <SensitiveCard v freshAuth?> (id="mail-sensitive", data-mail-sensitive):
 * Settings → Mail's relay, DKIM rotation and former retention (the old
 * sensitiveHtml / readSensitive / sensitive-save; the mockup's
 * sensitive_card). Saving always asks for a fresh sign-in.
 *
 *   - A useCardDraft over the view's sensitive draft WITHOUT the password:
 *     No relay (direct delivery), Relay host / port / user / SPF include,
 *     Clear it, the DKIM rotation and the former retention.
 *     validateSensitive's messages show under their fields and keep Save
 *     off (Review Focus 3).
 *   - The relay password (Review Focus 2) lives only in this component's
 *     uncontrolled #mail-relay-pw input, read through a ref at Save: never
 *     in React state (so never mirrored into the DOM value attribute), the
 *     draft hook, the TanStack cache, a URL, storage or a log. React keeps
 *     only whether one is typed (hasPw). It starts empty (placeholder
 *     "leave empty to keep it"), is sent only when typed (Clear it sends
 *     ""), and counts as one change. It is dropped (the input emptied) on
 *     Discard, a save, any failure but a cancelled sign-in, a changed
 *     server view (a refetch), pagehide, No relay, Clear it and unmount.
 *     When it was dropped without the admin asking and other changes
 *     remain, the draft waits (PW_AGAIN under the field, Save off, no
 *     footer retry) whether or not the relay moved: a retry never saves
 *     without the password the admin typed, and the old saved password is
 *     never sent to a new relay. Typing it, Clear it, No relay or Discard
 *     lift the wait. With nothing else changed, a note says to type it
 *     again. A refusal's text is shown with any echo of the typed password
 *     masked.
 *   - Save (data-mail-act="sensitive-save", <CardFooter fresh>) runs
 *     useFreshThen() synchronously inside the click, then PUTs
 *     sensitiveSaveBody(v, draft) (the everyday part is the server's
 *     saved values: plan ruling 6) with the proof. A cancelled sign-in
 *     sends nothing, keeps everything and shows nothing; freshAuth === null
 *     (the Hub offers no fresh sign-in) fails closed. A refusal whose field
 *     is this card's shows under it; anything else in the footer
 *     (fresh_auth_required with <FreshNote>, whose retry is a new Save
 *     click). Saved: the toast "Mail settings saved.". Every save that
 *     sent something ends with invalidateMail.
 *   - Read-only while impersonating: the fields are disabled, Save and
 *     Discard are <Button write>s.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Lock } from 'lucide-react';
import { api, unwrap, type MailSettingsView } from '@portcullis/api';
import { Input, cancelFreshAuth, toast, useCanWrite, type FreshAuthInfo } from '@portcullis/ui';
import { CardFooter } from '../card-footer';
import { SettingsCard } from '../settings-card';
import { useLeaveGuard } from '../../instance/leave-guard';
import { useCardDraft } from '../../../lib/hub-settings/draft';
import { sensitiveDraftOf, sensitiveSaveBody, validateSensitive } from '../../../lib/hub-settings/mail/body';
import { invalidateMail } from '../../../lib/hub-settings/mail/queries';
import { useFreshThen } from '../../../lib/access/fresh';
import { isFreshNeeded, shownRefusal, type Refusal } from '../../../lib/hub-settings/refusal';
import { jsonEq } from '../../../lib/settings/values';

export const SENSITIVE_TITLE = 'Relay, DKIM rotation and former accounts';
export const SENSITIVE_SUB = 'These change where all mail goes and how long data is kept.';
export const FOOTER_WORDS = 'Saving asks for a fresh sign-in with your security key';
export const SENSITIVE_SAVED = 'Mail settings saved.';
export const PW_PLACEHOLDER = 'leave empty to keep it';
export const PW_CLEARED = "The password you typed wasn't kept: type it again to change it.";
export const PW_AGAIN = 'Type the relay password again, tick Clear it, or Discard.';
export const NO_FRESH = "A fresh sign-in isn't available right now. Try again later.";
const MASK = '•••';

/** The card's draft: the view's sensitive draft without the password. */
type Fields = {
  relay_none: boolean;
  host: string;
  port: string;
  username: string;
  spf_include: string;
  clear_password: boolean;
  dkim_rotate: string;
  former_retention: string;
};

function fieldsOf(v: MailSettingsView): Fields {
  const d = sensitiveDraftOf(v);
  return {
    relay_none: d.relay_none,
    host: d.host,
    port: d.port,
    username: d.username,
    spf_include: d.spf_include,
    clear_password: d.clear_password,
    dkim_rotate: d.dkim_rotate,
    former_retention: d.former_retention,
  };
}

/** A Hub refusal's field → the key its message shows under (null: the footer). */
const FIELD_KEYS: Record<string, string> = {
  'relay.host': 'relay.host',
  'relay.port': 'relay.port',
  'relay.username': 'relay.username',
  'relay.spf_include': 'relay.spf_include',
  'relay.password': 'relay.password',
  dkim_rotate: 'dkim_rotate',
  former_retention: 'former_retention',
};

/** Masks every echo of the typed secret (a Hub never sends one; a hostile answer might). */
function masked(text: string, secret: string): string {
  return secret ? text.split(secret).join(MASK) : text;
}

function Err({ id, text }: { id: string; text?: string }) {
  if (!text) return null;
  return (
    <p id={id} role="alert" className="text-sm text-danger-text">
      {text}
    </p>
  );
}

function Field({
  label,
  htmlFor,
  hint,
  hintId,
  children,
}: {
  label: string;
  htmlFor: string;
  hint?: string;
  hintId?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-1">
      <label htmlFor={htmlFor} className="block text-sm font-medium">
        {label}
      </label>
      {children}
      {hint ? (
        <small id={hintId} className="block text-xs text-text-muted">
          {hint}
        </small>
      ) : null}
    </div>
  );
}

export interface SensitiveCardProps {
  /** GET /api/mail/settings (the server's saved values). */
  v: MailSettingsView;
  /** GET /api/mail/settings' fresh_auth: null means the Hub offers no fresh sign-in (fail closed). */
  freshAuth?: FreshAuthInfo | null;
}

export function SensitiveCard({ v, freshAuth }: SensitiveCardProps) {
  const qc = useQueryClient();
  const canWrite = useCanWrite();
  const then = useFreshThen();
  const base = React.useId().replace(/:/g, '');
  const card = useCardDraft<Fields>(fieldsOf(v), {
    guardKey: 'mail-sensitive',
    guardName: SENSITIVE_TITLE,
  });
  const d = card.draft;
  const b = v.bounds;

  // The write-only password: the uncontrolled input only (read at Save);
  // React state holds just whether one is typed.
  const pwRef = React.useRef<HTMLInputElement>(null);
  const [hasPw, setHasPw] = React.useState(false);
  /** The typed password was dropped without the admin asking (a failure, a refetch, pagehide). */
  const [pwCleared, setPwCleared] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<Refusal | null>(null);
  const [atField, setAtField] = React.useState<{ key: string; text: string } | null>(null);
  /** Empties the input; true when a password was typed. */
  const dropPw = React.useCallback((): boolean => {
    const el = pwRef.current;
    const had = !!el && el.value !== '';
    if (el) el.value = '';
    setHasPw(false);
    return had;
  }, []);

  // A changed server view (a refetch after any write): the typed password
  // isn't kept. Found during render (hasPw goes false); the layout effect
  // below then empties the input itself.
  const [seenV, setSeenV] = React.useState(v);
  if (seenV !== v && !jsonEq(seenV, v)) {
    setSeenV(v);
    if (hasPw) {
      setHasPw(false);
      setPwCleared(true);
    }
  }
  // The input never holds a password React counts as gone.
  React.useLayoutEffect(() => {
    const el = pwRef.current;
    if (!hasPw && el && el.value !== '') el.value = '';
  });

  // pagehide drops a typed password.
  React.useEffect(() => {
    if (!hasPw) return;
    const onHide = () => {
      if (dropPw()) setPwCleared(true);
    };
    window.addEventListener('pagehide', onHide);
    return () => window.removeEventListener('pagehide', onHide);
  }, [hasPw, dropPw]);

  // Unmount ends a sign-in in progress, so nothing is sent after it.
  const flowing = React.useRef(false);
  const live = React.useRef(true);
  React.useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      if (flowing.current) cancelFreshAuth();
    };
  }, []);

  const pwCounts = hasPw && !d.relay_none && !d.clear_password;
  const changes = card.changes + (pwCounts ? 1 : 0);
  useLeaveGuard('mail-sensitive-password', pwCounts && card.changes === 0, SENSITIVE_TITLE);

  // A dropped password (pwCleared) with other changes still in the draft:
  // saving them now would go out without the password the admin typed (and,
  // with a moved relay, send the old saved password to the new relay). Wait
  // for the password again (or Clear it, No relay, or Discard), whether or
  // not the relay moved.
  const pwLost = pwCleared && !hasPw && !d.clear_password && !d.relay_none && card.changes > 0;
  const checks = React.useMemo(() => {
    const e = validateSensitive({ ...d, password: '' }, b);
    if (pwLost) e['relay.password'] = PW_AGAIN;
    return e;
  }, [d, b, pwLost]);
  const invalid = Object.keys(checks).length > 0;
  // The footer's refusal: while the password is awaited, or at no changes
  // (its retry would have nothing to save), a fresh-needed one keeps its
  // text only: no FreshNote retry can fire.
  const footerError = error && (pwLost || changes === 0) && isFreshNeeded(error) ? { ...error, kind: undefined } : error;
  const shown: Record<string, string> = changes > 0 ? { ...checks } : {};
  // A Hub refusal at the password field says more than "type it again" (Save stays off either way).
  if (atField && (!shown[atField.key] || atField.key === 'relay.password')) shown[atField.key] = atField.text;

  const set = (patch: Partial<Fields>) => {
    setAtField(null);
    setError(null);
    // No relay or Clear it: a typed password would be ignored; don't keep it.
    if (patch.relay_none || patch.clear_password) dropPw();
    // Clear it answers the "type it again" (the saved password goes, none is sent anywhere).
    if (patch.clear_password) setPwCleared(false);
    card.set(patch);
  };
  const discard = () => {
    setAtField(null);
    setError(null);
    dropPw();
    setPwCleared(false);
    card.discard();
  };

  const onSave = () => {
    if (saving || invalid || changes === 0) return;
    if (freshAuth === null) {
      setError({ by: [], text: NO_FRESH, status: 0 });
      return;
    }
    const draft = d;
    const secret = pwCounts ? (pwRef.current?.value ?? '') : '';
    const body = sensitiveSaveBody(v, { ...draft, password: secret });
    let sent = false;
    setSaving(true);
    setError(null);
    setAtField(null);
    flowing.current = true;
    // No await before then(): the sign-in window opens inside the click.
    then((p) => {
      sent = true;
      return api
        .PUT('/api/mail/settings', { body: { ...body, ...p } })
        .then((r) => unwrap<MailSettingsView | undefined>(r));
    })
      .then(
        (answer) => {
          if (!live.current) return;
          dropPw();
          setPwCleared(false);
          card.saved(
            answer && typeof answer.dkim_rotate === 'string' ? fieldsOf(answer) : { ...draft, clear_password: false }
          );
          toast.success(SENSITIVE_SAVED);
        },
        (err: unknown) => {
          if (!live.current) return;
          const r = shownRefusal(err);
          // A cancelled sign-in: nothing was sent; keep everything, show nothing.
          if (!r) return;
          dropPw();
          if (secret) setPwCleared(true);
          const text = masked(r.text, secret);
          const key = !isFreshNeeded(r) && r.field ? FIELD_KEYS[r.field] : undefined;
          if (key) setAtField({ key, text });
          else setError({ ...r, text });
        }
      )
      .finally(() => {
        flowing.current = false;
        if (live.current) setSaving(false);
        if (sent) void invalidateMail(qc);
      });
  };

  const id = (k: string) => `${base}-${k}`;
  const errProps = (k: string, describedBy?: string) => ({
    ...(describedBy ? { 'aria-describedby': describedBy } : {}),
    ...(shown[k] ? { 'aria-invalid': true as const, 'aria-errormessage': id('e-' + k) } : {}),
  });
  const disabled = !canWrite;
  const relayOff = disabled || d.relay_none;
  const pwSet = !!v.relay?.password_set;
  const range = `${b.duration_hours.min}h–${b.duration_hours.max}h`;

  return (
    <SettingsCard
      id="mail-sensitive"
      data-mail-sensitive=""
      title={SENSITIVE_TITLE}
      sub={SENSITIVE_SUB}
      footer={
        <CardFooter
          changes={changes}
          onSave={onSave}
          onDiscard={discard}
          saving={saving}
          fresh
          error={footerError}
          stale={card.stale}
          invalid={invalid}
          words={changes === 0 ? FOOTER_WORDS : undefined}
          saveProps={{ 'data-mail-act': 'sensitive-save' }}
        />
      }
    >
      <div className="space-y-4">
        <label className="inline-flex items-center gap-2 text-sm" style={{ minHeight: 'var(--pc-touch)' }}>
          <input
            type="checkbox"
            data-mail-relay-none=""
            checked={d.relay_none}
            disabled={disabled}
            onChange={(e) => set({ relay_none: e.target.checked })}
            className="h-4 w-4 rounded border-border"
          />
          <span>No relay (direct delivery)</span>
        </label>

        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Relay host" htmlFor="mail-relay-host">
            <Input
              id="mail-relay-host"
              data-mail-relay-host=""
              value={d.host}
              disabled={relayOff}
              spellCheck={false}
              autoComplete="off"
              {...errProps('relay.host')}
              onChange={(e) => set({ host: e.target.value })}
            />
            <Err id={id('e-relay.host')} text={shown['relay.host']} />
          </Field>
          <Field label="Relay port" htmlFor="mail-relay-port">
            <Input
              id="mail-relay-port"
              data-mail-relay-port=""
              type="number"
              step="1"
              inputMode="numeric"
              min={b.relay_port.min}
              max={b.relay_port.max}
              value={d.port}
              disabled={relayOff}
              {...errProps('relay.port')}
              onChange={(e) => set({ port: e.target.value })}
              className="w-32"
            />
            <Err id={id('e-relay.port')} text={shown['relay.port']} />
          </Field>
          <Field label="Relay user" htmlFor="mail-relay-user">
            <Input
              id="mail-relay-user"
              data-mail-relay-user=""
              value={d.username}
              disabled={relayOff}
              spellCheck={false}
              autoComplete="off"
              {...errProps('relay.username')}
              onChange={(e) => set({ username: e.target.value })}
            />
            <Err id={id('e-relay.username')} text={shown['relay.username']} />
          </Field>
          <Field label="SPF include (optional)" htmlFor="mail-relay-spf">
            <Input
              id="mail-relay-spf"
              data-mail-relay-spf=""
              value={d.spf_include}
              disabled={relayOff}
              spellCheck={false}
              autoComplete="off"
              {...errProps('relay.spf_include')}
              onChange={(e) => set({ spf_include: e.target.value })}
            />
            <Err id={id('e-relay.spf_include')} text={shown['relay.spf_include']} />
          </Field>
        </div>

        <Field label="Relay password" htmlFor="mail-relay-pw">
          <Input
            id="mail-relay-pw"
            data-mail-relay-pw=""
            type="password"
            autoComplete="new-password"
            spellCheck={false}
            placeholder={PW_PLACEHOLDER}
            ref={pwRef}
            disabled={relayOff || d.clear_password}
            {...errProps('relay.password', id('pw-state'))}
            onChange={(e) => {
              setAtField(null);
              setError(null);
              // Only a real flip: an equal set would be queued as an eagerly
              // bailed-out update that React can replay after the refetch
              // drop above, bringing hasPw back.
              const typed = e.target.value !== '';
              if (typed !== hasPw) setHasPw(typed);
            }}
            className="font-mono md:max-w-md"
          />
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <span
              id={id('pw-state')}
              data-mail-relay-pw-state=""
              className="inline-flex items-center gap-1.5 text-text-muted"
            >
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              {pwSet ? 'set' : 'none'}
            </span>
            {pwSet ? (
              <label className="inline-flex items-center gap-2" style={{ minHeight: 'var(--pc-touch)' }}>
                <input
                  type="checkbox"
                  data-mail-relay-pw-clear=""
                  checked={d.clear_password}
                  disabled={relayOff}
                  onChange={(e) => set({ clear_password: e.target.checked })}
                  className="h-4 w-4 rounded border-border"
                />
                <span>Clear it</span>
              </label>
            ) : null}
          </div>
          {pwCleared && !hasPw && !pwLost && !d.clear_password ? (
            <p role="status" className="text-sm text-warn-text" data-mail-relay-pw-cleared="">
              {PW_CLEARED}
            </p>
          ) : null}
          <Err id={id('e-relay.password')} text={shown['relay.password']} />
        </Field>

        <div className="grid gap-3 md:grid-cols-2">
          <Field label="DKIM keys rotate every" htmlFor="mail-dkim-rotate" hint={range} hintId={id('h-dkim')}>
            <Input
              id="mail-dkim-rotate"
              data-mail-dkim-rotate-in=""
              value={d.dkim_rotate}
              disabled={disabled}
              spellCheck={false}
              autoComplete="off"
              {...errProps('dkim_rotate', id('h-dkim'))}
              onChange={(e) => set({ dkim_rotate: e.target.value })}
              className="w-40 font-mono"
            />
            <Err id={id('e-dkim_rotate')} text={shown.dkim_rotate} />
          </Field>
          <Field label="Former accounts kept for" htmlFor="mail-former-retention" hint={range} hintId={id('h-former')}>
            <Input
              id="mail-former-retention"
              data-mail-former-retention-in=""
              value={d.former_retention}
              disabled={disabled}
              spellCheck={false}
              autoComplete="off"
              {...errProps('former_retention', id('h-former'))}
              onChange={(e) => set({ former_retention: e.target.value })}
              className="w-40 font-mono"
            />
            <Err id={id('e-former_retention')} text={shown.former_retention} />
          </Field>
        </div>
      </div>
    </SettingsCard>
  );
}
