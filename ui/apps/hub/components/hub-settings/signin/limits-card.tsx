'use client';

/**
 * <LimitsCard view> (id="si-limits", data-signin-limits): Settings →
 * Sign-in's limits (the old limitsHtml / saveLimits, web/signin.js; the
 * mockup's "Limits").
 *
 * - The sub line, then the Hub's view.warning as an amber note
 *   (data-signin-limits-warning).
 * - One number field per LIMIT_FIELDS entry (data-signin-limit="<key>",
 *   aria-describedby="si-lim-<key>"), its unit beside it ("days", "valid
 *   at once") and, under its label, its hint with its bounds in
 *   <small id="si-lim-<key>">: "The most a person can pick when creating
 *   one (1–30).", "1–20", "Also how long Keycloak keeps its sign-in
 *   events (30–3650)." (the mockup's Limits).
 * - A useCardDraft over the three values (as typed: strings) and
 *   <CardFooter saveLabel="Save limits"> (data-signin-action="limits-save").
 *   While limitsProblem isn't empty its words show under the field they
 *   name (aria-invalid, aria-errormessage) and Save is off.
 * - Save: PUT /api/signin/limits with the three numbers, never asking the
 *   Hub first. Done: the answer (a LimitsView) is merged into ['signin'],
 *   the section's notes are cleared (this write replaces them), the toast
 *   "Limits saved.". Refused: the refusal at the "limits" err slot, the
 *   view read again (the draft stays). Either way the Settings counts are
 *   read again.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, unwrap, type LimitsView, type SignInView } from '@portcullis/api';
import { Input, toast, useCanWrite } from '@portcullis/ui';
import { CardFooter } from '../card-footer';
import { SettingsCard } from '../settings-card';
import { SignInErr } from './signin-err';
import { WarnNote } from './warn-note';
import { useCardDraft } from '../../../lib/hub-settings/draft';
import { invalidateSettingsCounts } from '../../../lib/hub-settings/attention';
import { shownRefusal } from '../../../lib/hub-settings/refusal';
import { LIMIT_FIELDS, limitsProblem, type LimitField, type LimitKey } from '../../../lib/hub-settings/signin/model';
import { SIGNIN_KEY, setSignInNotes } from '../../../lib/hub-settings/signin/queries';
import { setSignInErr } from '../../../lib/hub-settings/signin/errs';

export const LIMITS_SUB = 'Browser certificates and the sign-in history.';
export const LIMITS_SAVED = 'Limits saved.';

type Vals = Record<LimitKey, string>;

const ERR_KEY = 'limits';

function valsOf(view: SignInView): Vals {
  const l = view.limits;
  const s = (n: number | undefined) => (n == null ? '' : String(n));
  return {
    browser_cert_days: s(l?.browser_cert_days),
    browser_cert_max_active: s(l?.browser_cert_max_active),
    history_days: s(l?.history_days),
  };
}

/** The field limitsProblem's words name (they start with its label). */
function fieldOf(problem: string): LimitKey | undefined {
  return problem ? LIMIT_FIELDS.find((f) => problem.startsWith(f.label + ' '))?.key : undefined;
}

function LimitRow({
  f,
  view,
  value,
  problem,
  disabled,
  onChange,
}: {
  f: LimitField;
  view: SignInView;
  value: string;
  problem: string;
  disabled: boolean;
  onChange: (v: string) => void;
}) {
  const [lo, hi] = f.bounds(view);
  const inputId = `si-lim-${f.key}-input`;
  const hintId = `si-lim-${f.key}`;
  const errId = `si-lim-${f.key}-err`;
  return (
    <div data-signin-limit-row={f.key} className="grid gap-1 py-2 md:grid-cols-[minmax(0,16rem)_minmax(0,1fr)] md:gap-4">
      <div className="min-w-0">
        <label htmlFor={inputId} className="text-sm font-medium">
          {f.label}
        </label>
        <small id={hintId} className="block text-xs text-text-muted">
          {f.hint(lo, hi)}
        </small>
      </div>
      <div className="min-w-0 space-y-1">
        <div className="flex items-center gap-2">
          <Input
            id={inputId}
            type="number"
            step="1"
            inputMode="numeric"
            min={lo}
            max={hi}
            value={value}
            disabled={disabled}
            data-signin-limit={f.key}
            aria-describedby={hintId}
            aria-invalid={problem ? true : undefined}
            aria-errormessage={problem ? errId : undefined}
            onChange={(e) => onChange(e.target.value)}
            className="w-32"
          />
          <span className="text-sm text-text-muted">{f.unit}</span>
        </div>
        {/*
          Always mounted (empty when there's no problem), so the words are
          announced when they come. The bounds problem shows only after an
          edit, as in the old UI (validated on Save).
        */}
        <p id={errId} aria-live="polite" className="text-sm text-danger-text">
          {problem}
        </p>
      </div>
    </div>
  );
}

export function LimitsCard({ view }: { view: SignInView }) {
  const qc = useQueryClient();
  const canWrite = useCanWrite();
  const card = useCardDraft<Vals>(valsOf(view), { guardKey: 'signin-limits', guardName: 'Limits' });
  const [saving, setSaving] = React.useState(false);
  const draft = card.draft;
  const problem = card.changes > 0 ? limitsProblem(draft, view) : '';
  const bad = fieldOf(problem);

  const onSave = () => {
    if (saving || limitsProblem(draft, view)) return;
    const body = {
      browser_cert_days: Number(draft.browser_cert_days),
      browser_cert_max_active: Number(draft.browser_cert_max_active),
      history_days: Number(draft.history_days),
    };
    setSaving(true);
    setSignInErr(qc, ERR_KEY, null);
    void (async () => {
      try {
        const lv = await unwrap<LimitsView>(await api.PUT('/api/signin/limits', { body }));
        qc.setQueryData<SignInView>(SIGNIN_KEY, (v) =>
          v ? { ...v, limits: lv.limits, ceiling_days: lv.ceiling_days, effective: lv.effective, warning: lv.warning } : v
        );
        card.saved({
          browser_cert_days: String(lv.limits.browser_cert_days),
          browser_cert_max_active: String(lv.limits.browser_cert_max_active),
          history_days: String(lv.limits.history_days),
        });
        setSignInNotes(qc, []);
        toast.success(LIMITS_SAVED);
      } catch (err) {
        const r = shownRefusal(err);
        if (r) setSignInErr(qc, ERR_KEY, r);
        // What the Hub holds now (the draft stays, rebased on it).
        void qc.invalidateQueries({ queryKey: SIGNIN_KEY, exact: true });
      } finally {
        void invalidateSettingsCounts(qc);
        setSaving(false);
      }
    })();
  };

  return (
    <SettingsCard
      id="si-limits"
      data-signin-limits=""
      title="Limits"
      sub={LIMITS_SUB}
      footer={
        <div data-signin-limits-foot="">
          <CardFooter
            changes={card.changes}
            onSave={onSave}
            onDiscard={card.discard}
            saving={saving}
            stale={card.stale}
            invalid={!!problem}
            saveLabel="Save limits"
            saveProps={{ 'data-signin-action': 'limits-save' }}
          />
          <SignInErr errKey={ERR_KEY} />
        </div>
      }
    >
      <div className="space-y-2">
        {view.warning ? (
          <WarnNote data-signin-limits-warning="">{view.warning}</WarnNote>
        ) : null}
        <div className="divide-y divide-border">
          {LIMIT_FIELDS.map((f) => (
            <LimitRow
              key={f.key}
              f={f}
              view={view}
              value={draft[f.key]}
              problem={bad === f.key ? problem : ''}
              disabled={!canWrite}
              onChange={(v) => card.set({ [f.key]: v } as Partial<Vals>)}
            />
          ))}
        </div>
      </div>
    </SettingsCard>
  );
}
