'use client';

/**
 * <MailSettingsCard v> (id="mail-settings", data-mail-settings): Settings →
 * Mail's everyday settings (the old settingsHtml's data-mail-settings form,
 * readSettings and settings-save; the mockup's settings_card).
 *
 * - A useCardDraft over draftOf(v) (count: changesOf) with: Primary
 *   domain (#mail-primary, the domains whose state is on), the spam score
 *   (#mail-junk, #mail-reject, min / max from bounds), the blocklists
 *   (data-mail-dnsbl), Always accept / refuse (#mail-allow, #mail-block),
 *   the sending limits (#mail-rph, #mail-rpd) and the mailbox sizes
 *   (<QuotaRows>; ruling 2: unordered, the largest size wins).
 * - Review Focus 3: validateSettings' messages show under their fields
 *   (role="alert", aria-invalid, aria-errormessage) while the card has
 *   changes, and keep Save off (CardFooter invalid).
 * - Save (data-mail-act="settings-save") PUTs settingsBody(draft), with no
 *   proof. A refusal whose field names a field of this card shows under it
 *   (a quota row's only when its id is a saved row of the draft: the Hub
 *   names a new row by an id it predicts); anything else shows in
 *   data-mail-result. Saved: the toast and the line "Mail settings
 *   saved." in data-mail-result, saved(draftOf(answer)). Every save ends
 *   with invalidateMail.
 * - Read-only while impersonating: the fields are disabled and Save /
 *   Discard / Add a group are <Button write>s.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, unwrap, type MailSettingsView } from '@portcullis/api';
import { Input, toast, useCanWrite } from '@portcullis/ui';
import { CardFooter } from '../card-footer';
import { InUseNote } from '../in-use-note';
import { SettingsCard } from '../settings-card';
import { QuotaRows } from './quota-rows';
import { useCardDraft } from '../../../lib/hub-settings/draft';
import {
  changesOf,
  draftOf,
  settingsBody,
  validateSettings,
  type SettingsDraft,
} from '../../../lib/hub-settings/mail/body';
import { gib } from '../../../lib/hub-settings/mail/model';
import { invalidateMail } from '../../../lib/hub-settings/mail/queries';
import { isInUse, refusalOf, type Refusal } from '../../../lib/hub-settings/refusal';
import { useDirectory } from '../../../lib/apps/queries';

export const QUOTA_HINT = (defaultGib: number) =>
  `When a person is in several groups, the largest size wins. Default ${defaultGib} GiB.`;
export const SETTINGS_SAVED = 'Mail settings saved.';

const DNSBL = ['spamhaus', 'spamcop', 'barracuda'] as const;

/** The card's own top-level fields (the API's names): a refusal naming one shows at it. */
const FIELDS = new Set([
  'primary_domain',
  'spam.junk_score',
  'spam.reject_score',
  'spam.dnsbl',
  'spam.allow',
  'spam.block',
  'limits.recipients_per_hour',
  'limits.recipients_per_day',
  'quota_default_bytes',
  'quotas',
]);

/**
 * Where a Hub refusal shows: the field key it lands on in this card, or
 * null for data-mail-result. A quota row's refusal lands on it only when
 * the id is a saved row of the draft.
 */
export function refusalField(field: string | undefined, d: SettingsDraft): string | null {
  if (!field) return null;
  if (FIELDS.has(field)) return field;
  const m = /^quotas\.record\.([^.]+)(?:\.(.+))?$/.exec(field);
  if (!m) return null;
  const id = m[1]!;
  if (!d.quotas.some((q) => q.id === id)) return null;
  return 'quotas.record.' + id + '.' + (m[2] === 'bytes' ? 'bytes' : 'group');
}

type Result = { r: Refusal } | { ok: true } | null;

const SELECT =
  'flex w-full max-w-md rounded border border-border bg-surface px-3 py-2 text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50';
const AREA =
  'flex min-h-[4.5rem] w-full max-w-md rounded border border-border bg-surface px-3 py-2 font-mono text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50';

function Err({ id, text }: { id: string; text?: string }) {
  if (!text) return null;
  return (
    <p id={id} role="alert" className="text-sm text-danger-text">
      {text}
    </p>
  );
}

/** One field row (the mockups' frow): the label and hint on the left, the control on the right. */
function Row({
  label,
  htmlFor,
  labelId,
  hint,
  hintId,
  children,
}: {
  label: string;
  htmlFor?: string;
  labelId?: string;
  hint?: string;
  hintId?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid gap-1 py-3 md:grid-cols-[minmax(0,14rem)_minmax(0,1fr)] md:gap-4">
      <div className="min-w-0">
        {htmlFor ? (
          <label htmlFor={htmlFor} id={labelId} className="text-sm font-medium">
            {label}
          </label>
        ) : (
          <span id={labelId} className="text-sm font-medium">
            {label}
          </span>
        )}
        {hint ? (
          <small id={hintId} className="block text-xs text-text-muted">
            {hint}
          </small>
        ) : null}
      </div>
      <div className="min-w-0 space-y-1">{children}</div>
    </div>
  );
}

export interface MailSettingsCardProps {
  v: MailSettingsView;
}

export function MailSettingsCard({ v }: MailSettingsCardProps) {
  const qc = useQueryClient();
  const canWrite = useCanWrite();
  const dir = useDirectory();
  const base = React.useId().replace(/:/g, '');
  const card = useCardDraft<SettingsDraft>(draftOf(v), {
    guardKey: 'mail-settings',
    guardName: 'Mail settings',
    count: changesOf,
  });
  const [saving, setSaving] = React.useState(false);
  const [result, setResult] = React.useState<Result>(null);
  /** A Hub refusal shown at one of this card's fields. */
  const [atField, setAtField] = React.useState<{ key: string; text: string } | null>(null);
  const d = card.draft;
  const b = v.bounds;

  const checks = React.useMemo(() => validateSettings(d, b), [d, b]);
  const invalid = Object.keys(checks).length > 0;
  const shown: Record<string, string> = card.changes > 0 ? { ...checks } : {};
  if (atField && !shown[atField.key]) shown[atField.key] = atField.text;

  const set = (patch: Partial<SettingsDraft>) => {
    setAtField(null);
    setResult(null);
    card.set(patch);
  };
  const discard = () => {
    setAtField(null);
    setResult(null);
    card.discard();
  };

  const onSave = () => {
    if (saving || invalid || card.changes === 0) return;
    const draft = d;
    setSaving(true);
    setResult(null);
    setAtField(null);
    void (async () => {
      try {
        const answer = await unwrap<MailSettingsView | undefined>(
          await api.PUT('/api/mail/settings', { body: settingsBody(draft) })
        );
        card.saved(answer && answer.spam ? draftOf(answer) : draft);
        setResult({ ok: true });
        toast.success(SETTINGS_SAVED);
      } catch (err) {
        const r = refusalOf(err);
        const key = isInUse(r) ? null : refusalField(r.field, draft);
        if (key) setAtField({ key, text: r.text });
        else setResult({ r });
      } finally {
        setSaving(false);
        await invalidateMail(qc);
      }
    })();
  };

  const id = (k: string) => `${base}-${k}`;
  const errProps = (k: string) =>
    shown[k] ? { 'aria-invalid': true as const, 'aria-errormessage': id('e-' + k) } : {};
  const disabled = !canWrite;

  const onDomains = (v.domains || []).filter((x) => x.state === 'on').map((x) => x.name);
  const primaryOpts =
    onDomains.includes(d.primary_domain) || !d.primary_domain ? onDomains : [d.primary_domain, ...onDomains];
  const groupNames = dir.data?.groups?.map((g) => g.name);

  const resultNode =
    result && 'r' in result ? (
      isInUse(result.r) ? (
        <InUseNote refusal={result.r} />
      ) : (
        <p role="alert" className="text-sm text-danger-text">
          {result.r.text}
        </p>
      )
    ) : result ? (
      <p role="status" className="text-sm text-success-text">
        {SETTINGS_SAVED}
      </p>
    ) : null;

  return (
    <SettingsCard
      id="mail-settings"
      data-mail-settings=""
      title="Spam filter, sending limits, mailbox sizes"
      footer={
        <div className="space-y-2">
          <CardFooter
            changes={card.changes}
            onSave={onSave}
            onDiscard={discard}
            saving={saving}
            stale={card.stale}
            invalid={invalid}
            saveProps={{ 'data-mail-act': 'settings-save' }}
          />
          <div data-mail-result="">{resultNode}</div>
        </div>
      }
    >
      <div className="divide-y divide-border">
        <Row
          label="Primary domain"
          htmlFor="mail-primary"
          hint="Every login and first address."
          hintId={id('h-primary')}
        >
          <select
            id="mail-primary"
            data-mail-primary=""
            value={d.primary_domain}
            disabled={disabled}
            aria-describedby={id('h-primary')}
            {...errProps('primary_domain')}
            onChange={(e) => set({ primary_domain: e.target.value })}
            className={SELECT}
            style={{ minHeight: 'var(--pc-touch)' }}
          >
            {primaryOpts.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
          <Err id={id('e-primary_domain')} text={shown.primary_domain} />
        </Row>

        <Row label="Spam score" labelId={id('l-spam')} hint="Lower is stricter." hintId={id('h-spam')}>
          <div role="group" aria-labelledby={id('l-spam')} className="flex flex-wrap gap-4">
            <div className="space-y-1">
              <label htmlFor="mail-junk" className="block text-xs text-text-muted">
                Junk at
              </label>
              <Input
                id="mail-junk"
                data-mail-junk=""
                type="number"
                step="1"
                inputMode="numeric"
                min={b.junk_score.min}
                max={b.junk_score.max}
                value={d.junk}
                disabled={disabled}
                aria-describedby={id('h-spam')}
                {...errProps('spam.junk_score')}
                onChange={(e) => set({ junk: e.target.value })}
                className="w-28"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="mail-reject" className="block text-xs text-text-muted">
                Reject at
              </label>
              <Input
                id="mail-reject"
                data-mail-reject=""
                type="number"
                step="1"
                inputMode="numeric"
                min={b.reject_score.min}
                max={b.reject_score.max}
                value={d.reject}
                disabled={disabled}
                aria-describedby={id('h-spam')}
                {...errProps('spam.reject_score')}
                onChange={(e) => set({ reject: e.target.value })}
                className="w-28"
              />
            </div>
          </div>
          <Err id={id('e-spam.junk_score')} text={shown['spam.junk_score']} />
          <Err id={id('e-spam.reject_score')} text={shown['spam.reject_score']} />
        </Row>

        <Row label="Blocklists" labelId={id('l-dnsbl')}>
          <div role="group" aria-labelledby={id('l-dnsbl')} className="flex flex-wrap gap-x-5 gap-y-1">
            {DNSBL.map((k) => (
              <label
                key={k}
                className="inline-flex items-center gap-2 text-sm"
                style={{ minHeight: 'var(--pc-touch)' }}
              >
                <input
                  type="checkbox"
                  data-mail-dnsbl={k}
                  checked={d.dnsbl[k]}
                  disabled={disabled}
                  onChange={(e) => set({ dnsbl: { ...d.dnsbl, [k]: e.target.checked } })}
                  className="h-4 w-4 rounded border-border"
                />
                <span>{k}</span>
              </label>
            ))}
          </div>
          <Err id={id('e-spam.dnsbl')} text={shown['spam.dnsbl']} />
        </Row>

        {(
          [
            ['allow', 'Always accept', 'spam.allow'],
            ['block', 'Always refuse', 'spam.block'],
          ] as const
        ).map(([k, label, field]) => (
          <Row
            key={k}
            label={label}
            htmlFor={'mail-' + k}
            hint="Domains or addresses, one per line."
            hintId={id('h-' + k)}
          >
            <textarea
              id={'mail-' + k}
              {...{ ['data-mail-' + k]: '' }}
              rows={3}
              value={d[k]}
              disabled={disabled}
              spellCheck={false}
              aria-describedby={id('h-' + k)}
              {...errProps(field)}
              onChange={(e) => set({ [k]: e.target.value } as Partial<SettingsDraft>)}
              className={AREA}
            />
            <Err id={id('e-' + field)} text={shown[field]} />
          </Row>
        ))}

        <Row label="Sending limits" labelId={id('l-limits')} hint="Per person." hintId={id('h-limits')}>
          <div role="group" aria-labelledby={id('l-limits')} className="flex flex-wrap gap-4">
            <div className="space-y-1">
              <label htmlFor="mail-rph" className="block text-xs text-text-muted">
                Recipients per hour
              </label>
              <Input
                id="mail-rph"
                data-mail-rph=""
                type="number"
                step="1"
                inputMode="numeric"
                min={b.recipients_per_hour.min}
                max={b.recipients_per_hour.max}
                value={d.rph}
                disabled={disabled}
                aria-describedby={id('h-limits')}
                {...errProps('limits.recipients_per_hour')}
                onChange={(e) => set({ rph: e.target.value })}
                className="w-32"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="mail-rpd" className="block text-xs text-text-muted">
                <span className="sr-only">Recipients</span> per day
              </label>
              <Input
                id="mail-rpd"
                data-mail-rpd=""
                type="number"
                step="1"
                inputMode="numeric"
                min={b.recipients_per_day.min}
                max={b.recipients_per_day.max}
                value={d.rpd}
                disabled={disabled}
                aria-describedby={id('h-limits')}
                {...errProps('limits.recipients_per_day')}
                onChange={(e) => set({ rpd: e.target.value })}
                className="w-32"
              />
            </div>
          </div>
          <Err id={id('e-limits.recipients_per_hour')} text={shown['limits.recipients_per_hour']} />
          <Err id={id('e-limits.recipients_per_day')} text={shown['limits.recipients_per_day']} />
        </Row>

        <Row
          label="Mailbox size per group"
          labelId={id('l-quotas')}
          hint={QUOTA_HINT(gib(v.quota_default_bytes))}
          hintId={id('h-quotas')}
        >
          <QuotaRows
            rows={d.quotas}
            defaultGib={d.quota_default_gib}
            onChange={(quotas) => set({ quotas })}
            onDefaultChange={(g) => set({ quota_default_gib: g })}
            errors={shown}
            bounds={b}
            labelledBy={id('l-quotas')}
            groupNames={groupNames}
            disabled={disabled}
          />
        </Row>
      </div>
    </SettingsCard>
  );
}
