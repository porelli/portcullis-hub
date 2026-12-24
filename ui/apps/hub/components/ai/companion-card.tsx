'use client';

/**
 * <CompanionCard id view c greyed running>: one MCP companion of the
 * instance (the old aiCompanionHtml / saveAICompanion / revokeAICompanion
 * / dismissAIUser; instance-tabs.html's AI frame): its name, state and
 * source, its facts, the people who left before their account could be
 * matched (Dismiss…), its own rules, the AI support switch and mode with
 * Save, and Revoke AI credentials now… with a person picker (empty:
 * everyone). Every write asks with confirm() first (Save only while the
 * app is running); Save's and Revoke's refusals show in the card's
 * data-ai-result, a Dismiss refusal in that person's row, never a toast.
 * Names and notes are text, never HTML.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { CompanionView, InstanceAIResult, InstanceAIView } from '@portcullis/api';
import { Button, Mono, confirm, toast } from '@portcullis/ui';
import { AI_MODE_LABEL, companionFacts, companionState, sourceBadge, type Fact } from '../../lib/ai/model';
import { useOpProgress } from '../op/op-progress-context';
import { Pick } from '../settings/editors/pick';
import { aiKey, dismissAI, putAI, revokeAI } from './ai-api';
import { SaveResult, type Result } from './save-result';
import { ToneBadge } from './tone-badge';

function FactValue({ f }: { f: Fact }) {
  return (
    <>
      {f.text}
      {f.codes?.map((c, i) => (
        <React.Fragment key={c}>
          {i > 0 && ', '}
          <Mono className="break-all text-xs">{c}</Mono>
        </React.Fragment>
      ))}
      {f.source && (
        <>
          {' · '}
          <a className="underline" href={f.source} target="_blank" rel="noopener noreferrer">
            source ↗
          </a>
        </>
      )}
    </>
  );
}

export function revokeQuestion(user: string, name: string): string {
  return user
    ? 'Revoke ' + user + "'s AI credentials for " + name + ' now?'
    : "Revoke everyone's AI credentials for " + name + ' now (revoke_all)?';
}

export function CompanionCard({
  id,
  view,
  c,
  greyed,
  running,
  onSaved,
}: {
  id: string;
  view: InstanceAIView;
  c: CompanionView;
  /** Why the switches are greyed out ('' = they work). */
  greyed: string;
  running: boolean;
  onSaved: (res: InstanceAIResult) => void;
}) {
  const name = c.name;
  const label = c.label || name;
  const queryClient = useQueryClient();
  const progress = useOpProgress();
  const headingId = React.useId();
  const [enabled, setEnabled] = React.useState(c.enabled);
  const [mode, setMode] = React.useState(c.mode);
  const [revokeUser, setRevokeUser] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [result, setResult] = React.useState<Result | null>(null);
  /** The person whose Dismiss POST runs (null: none). */
  const [dismissing, setDismissing] = React.useState<string | null>(null);
  /** Each person's Dismiss refusal, shown in their row. */
  const [dismissErrors, setDismissErrors] = React.useState<Record<string, string>>({});

  // A new answer (a save, a reload) resets the switch and mode to it.
  const [seen, setSeen] = React.useState({ enabled: c.enabled, mode: c.mode });
  if (seen.enabled !== c.enabled || seen.mode !== c.mode) {
    setSeen({ enabled: c.enabled, mode: c.mode });
    setEnabled(c.enabled);
    setMode(c.mode);
  }

  const state = companionState(c, view);
  const src = sourceBadge(c);
  const facts = companionFacts(c);
  const modes = c.modes || [];
  const reload = () => queryClient.invalidateQueries({ queryKey: aiKey(id) });
  const fail = (err: unknown) => setResult({ ok: false, text: (err as Error).message || 'Failed' });

  const save = async () => {
    if (
      running &&
      !(await confirm({
        title: 'Save AI support for ' + name + '?',
        body: 'The app is running: saving AI support for ' + name + ' restarts it.',
        confirmLabel: 'Save',
      }))
    )
      return;
    setBusy(true);
    setResult(null);
    // The mode is sent only when there is a choice (the old body).
    const body = (modes.length > 1 ? { enabled, mode } : { enabled }) as { enabled: boolean; mode: string | null };
    try {
      const r = await putAI(id, { companions: { [name]: body } });
      if (r.kind === 'op') {
        // An enabled instance: the switch runs in the background (202).
        progress.open(r.op.instance || id, r.op.op_id);
        void reload();
        return;
      }
      onSaved(r.res);
      void queryClient.invalidateQueries({ queryKey: ['ai-activity', id] });
      setResult({ ok: true, text: 'Saved' + (r.res.restarts ? ': the app restarted.' : '.'), warnings: r.res.warnings });
      toast.success('AI support for ' + name + ' saved.');
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  const revoke = async () => {
    if (busy) return;
    const user = revokeUser.trim().toLowerCase();
    if (
      !(await confirm({
        title: 'Revoke AI credentials now?',
        body: revokeQuestion(user, name),
        confirmLabel: 'Revoke',
        danger: true,
      }))
    )
      return;
    setBusy(true);
    setResult(null);
    try {
      await revokeAI(id, name, user);
      setRevokeUser('');
      void queryClient.invalidateQueries({ queryKey: ['ai-activity', id] });
      await reload();
      setResult({ ok: true, text: 'Revoked for ' + (user || 'everyone') + '.' });
      toast.success('AI credentials revoked.');
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  const dismiss = async (user: string) => {
    if (dismissing) return;
    if (
      !(await confirm({
        title: 'Dismiss ' + user + '?',
        body: 'Only do this once their account was deactivated or deleted in the app: otherwise they keep their access to it.',
        confirmLabel: 'Dismiss',
        danger: true,
      }))
    )
      return;
    setDismissing(user);
    setDismissErrors((e) => {
      const next = { ...e };
      delete next[user];
      return next;
    });
    try {
      await dismissAI(id, name, user);
      await reload();
      toast.success(user + ' dismissed.');
    } catch (err) {
      // The refusal shows in that person's row, not at the card's bottom.
      setDismissErrors((e) => ({ ...e, [user]: (err as Error).message || 'Failed' }));
    } finally {
      setDismissing(null);
    }
  };

  return (
    <section
      data-ai-companion={name}
      aria-labelledby={headingId}
      className="min-w-0 space-y-3 rounded-lg border border-border bg-surface p-4"
    >
      <h2 id={headingId} className="break-words text-base font-semibold">
        {label} <Mono className="text-xs font-normal">{name}</Mono>
      </h2>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <ToneBadge tone={state.tone} data-ai-state="">
          {state.word}
        </ToneBadge>
        <ToneBadge tone={src.tone} data-ai-source="">
          {src.word}
        </ToneBadge>
        <span className="text-text-muted">{src.sentence}</span>
      </div>
      {state.sentence && <p className="text-sm">{state.sentence}</p>}
      {c.last_error && (
        <p role="alert" className="text-sm text-danger-text">
          Last error: {c.last_error}
        </p>
      )}
      <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
        {facts.map((f) => (
          <React.Fragment key={f.label}>
            <dt className="font-medium">{f.label}</dt>
            <dd className="min-w-0 break-words">
              <FactValue f={f} />
            </dd>
          </React.Fragment>
        ))}
      </dl>
      {(c.unmatched || []).length > 0 && (
        <div data-ai-unmatched="" className="space-y-2 rounded-md border border-danger/60 p-3 text-sm text-danger-text">
          <p>
            <b>Left before their account could be matched</b> — their other sessions and tokens in the app remain:
            deactivate or delete them in {label} (Settings &gt; People), then dismiss.
          </p>
          <ul className="space-y-1">
            {c.unmatched!.map((u) => (
              <li key={u} className="flex flex-wrap items-center gap-2">
                <Mono className="text-xs">{u}</Mono>
                <Button
                  write
                  type="button"
                  size="sm"
                  variant="outline"
                  className="text-danger-text"
                  data-ai-dismiss=""
                  data-user={u}
                  disabled={dismissing !== null}
                  onClick={() => void dismiss(u)}
                >
                  Dismiss…
                </Button>
                {dismissErrors[u] && (
                  <p role="alert" className="basis-full" data-ai-dismiss-error="">
                    {dismissErrors[u]}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {c.own_rules && (
        <p data-ai-own-rules="" className="rounded-md border border-warn/60 p-3 text-sm text-warn-text">
          {label} applies its own rules: people sign in to it with the app&apos;s own sign-in, and Portcullis
          doesn&apos;t log or confirm its AI actions.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <label className="inline-flex items-center gap-2 text-sm" style={{ minHeight: 'var(--pc-touch)' }}>
          <input
            type="checkbox"
            role="switch"
            data-ai-sw=""
            checked={enabled}
            disabled={!!greyed}
            onChange={(e) => setEnabled(e.target.checked)}
            className="h-5 w-5"
          />
          AI support
        </label>
        {modes.length > 1 ? (
          <select
            data-ai-mode=""
            aria-label="Mode"
            value={mode}
            disabled={!!greyed}
            onChange={(e) => setMode(e.target.value)}
            className="rounded border border-border bg-surface px-2 text-sm"
            style={{ minHeight: 'var(--pc-touch)' }}
          >
            {modes.map((m) => (
              <option key={m} value={m}>
                {AI_MODE_LABEL[m] || m}
              </option>
            ))}
          </select>
        ) : (
          <ToneBadge tone="off">{AI_MODE_LABEL[c.mode] || c.mode}</ToneBadge>
        )}
        <Button write type="button" size="sm" data-ai-save="" disabled={!!greyed || busy} onClick={() => void save()}>
          Save
        </Button>
      </div>
      {greyed && <p className="text-sm text-text-muted">{greyed}</p>}
      {c.identity_mode !== 'identity_headers' && (
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-0 max-w-xs grow">
              <Pick
                kind="person"
                population
                label="Revoke for"
                data-ai-revoke-user=""
                placeholder="username (empty: everyone)"
                value={revokeUser}
                onChange={(v) => setRevokeUser(v)}
              />
            </div>
            <Button write type="button" size="sm" variant="outline" className="text-danger-text" data-ai-revoke="" disabled={busy} onClick={() => void revoke()}>
              Revoke AI credentials now…
            </Button>
          </div>
          <p className="text-xs text-text-muted">
            {c.identity_mode === 'app_oauth'
              ? "Revoking ends their AI access through the app's own sign-in; they sign in again in the app."
              : "Revoking ends the app-side AI credentials at once (the app's revoke hook); people's assistants get new ones on their next request while AI support is on."}
          </p>
        </div>
      )}
      <SaveResult result={result} />
    </section>
  );
}
