'use client';

/**
 * <AISupportCard s> (id="ai-support"): Settings → AI's gate settings (the
 * old aiSettingsHtml / saveAISettings; the mockup's settings_card), a
 * <SettingsCard> wrapping <form id="ai-settings-form">. In order:
 *
 * - without a gate (!s.gate_present) the red note data-ai-no-gate first;
 * - <MasterSwitch> (applies at once, outside the draft);
 * - AI clients offered (#ai-clients): a table (Client, Keycloak client,
 *   Offered, Portcullis admin MCP) on desktop, a stacked row per client
 *   (data-ai-client-row) below md; one checkbox per flag
 *   (data-ai-client, data-ai-flag, aria-label "<label> offered" / "<label>
 *   may use the Portcullis admin MCP"), then the drawn note;
 * - Portcullis MCP (#ai-mcp): hub.<domain>/mcp and people.<domain>/mcp
 *   (session.domain);
 * - Connection length (#ai-connection): #ai-idle and #ai-max with "days
 *   (<min>–<max>)" from the bounds, then the old note verbatim;
 * - Rate limits (#ai-limits): a two-column grid from md, one field per
 *   AI_LIMITS row (#ai-lim-<k>, data-ai-limit, min/max from the bounds),
 *   fanout's hint "at most <max>";
 * - Allowed origins (#ai-origins-block): <textarea id="ai-origins">;
 * - the reach note data-ai-reach (info).
 *
 * The footer is 7.0's <CardFooter saveLabel="Save AI settings"> over
 * useCardDraft(draftOf(s)) counted by changeCount; while dirty it shows
 * the first unticked client's "<label> unticked: its connections end on
 * save" (data-ai-save-warning). A field in error (settingsChanges' errors:
 * the bounds, a whole number) says so at the field (aria-invalid,
 * aria-errormessage, aria-describedby) and turns Save off. Save sends only
 * what changed (settingsChanges' update); with saveWarnings it asks first
 * in saveAIDialog. Done: the answer becomes the settings read and the
 * draft's base, "Saved." in #ai-settings-result and the toast "AI settings
 * saved."; refused: the refusal in #ai-settings-result (role="alert"), the
 * draft kept. Either way ['ai'] and the Settings counts are read again
 * (useSaveAISettings). While impersonating every control is off and
 * nothing is sent (READ_ONLY_REASON on the switch and the footer).
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AISettingsView } from '@portcullis/api';
import { Mono, cn, toast, useCanWrite, useMediaQuery, useSession } from '@portcullis/ui';
import { CardFooter } from '../card-footer';
import { SettingsCard } from '../settings-card';
import { MasterSwitch } from './master-switch';
import { saveAIDialog } from './save-ai-dialog';
import { useCardDraft } from '../../../lib/hub-settings/draft';
import { shownRefusal, type Refusal } from '../../../lib/hub-settings/refusal';
import {
  AI_CLIENTS,
  AI_LIMITS,
  changeCount,
  draftOf,
  saveWarnings,
  settingsChanges,
  type AIClientKey,
  type AIDraft,
} from '../../../lib/hub-settings/ai/model';
import { AI_SETTINGS_KEY, useSaveAISettings } from '../../../lib/hub-settings/ai/queries';

export const AI_SAVED = 'AI settings saved.';

export const CONNECTION_NOTE =
  "After that the person signs in again in their AI assistant. Access tokens last 5 minutes; refresh tokens don't rotate (Keycloak can't do it per client), so Disconnect and the limits above are what end a connection.";

const CLIENTS_NOTE =
  'Unticking a client deletes its Keycloak client, and everyone’s connections through it end. The admin MCP is off for every client by default: administrators only, and only through the clients ticked here.';

type Flag = 'offered' | 'admin';

const flagLabel = (label: string, f: Flag) => (f === 'offered' ? `${label} offered` : `${label} may use the Portcullis admin MCP`);

const BOX = 'h-[18px] w-[18px] shrink-0 accent-[var(--pc-accent)] disabled:cursor-not-allowed disabled:opacity-50';
const FIELD =
  'h-10 rounded border border-border bg-surface px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-danger';

function Sub({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <div id={id} className="scroll-mt-4 space-y-2 pt-4">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </div>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return <p className="text-sm text-text-muted">{children}</p>;
}

/** The first unticked client's footer words (the drawn "Claude Code unticked: its connections end on save"). */
function untickedWords(update: ReturnType<typeof settingsChanges>['update']): string | undefined {
  const hit = AI_CLIENTS.find(([k]) => update.clients?.[k]?.offered === false);
  return hit ? `${hit[1]} unticked: its connections end on save` : undefined;
}

/** A number field: its label, the hint (bounds), the error at the field. */
function NumField({
  id,
  label,
  hint,
  value,
  bound,
  error,
  disabled,
  hook,
  inline,
  onChange,
}: {
  id: string;
  label: string;
  hint?: string;
  value: string;
  bound?: { min: number; max: number };
  error?: string;
  disabled: boolean;
  hook?: string;
  /** The hint beside the input ("days (1–30)") rather than under it. */
  inline?: boolean;
  onChange: (v: string) => void;
}) {
  const hintId = `${id}-hint`;
  const errId = `${id}-err`;
  const describedBy = [hint ? hintId : undefined, error ? errId : undefined].filter(Boolean).join(' ') || undefined;
  const hintEl = hint ? (
    <small id={hintId} className={cn('text-xs text-text-muted', !inline && 'block')}>
      {hint}
    </small>
  ) : null;
  return (
    <div className="min-w-0 space-y-1">
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <input
          id={id}
          type="number"
          step="1"
          inputMode="numeric"
          min={bound?.min}
          max={bound?.max}
          value={value}
          disabled={disabled}
          data-ai-limit={hook}
          aria-describedby={describedBy}
          aria-invalid={error ? true : undefined}
          aria-errormessage={error ? errId : undefined}
          onChange={(e) => onChange(e.target.value)}
          className={cn(FIELD, 'w-32')}
        />
        {inline ? hintEl : null}
      </div>
      {inline ? null : hintEl}
      {/* Always mounted, so the words are announced when they come. */}
      <p id={errId} aria-live="polite" className="text-sm text-danger-text">
        {error ?? ''}
      </p>
    </div>
  );
}

type Result = { saved: true } | { refusal: Refusal } | null;

export function AISupportCard({ s }: { s: AISettingsView }) {
  const qc = useQueryClient();
  const session = useSession();
  const canWrite = useCanWrite();
  const wide = useMediaQuery('(min-width: 768px)');
  const card = useCardDraft<AIDraft>(draftOf(s), {
    // The draft against the settings as read (the draft never holds enabled).
    count: (_base, d) => changeCount(d, s),
    guardKey: 'ai-settings',
    guardName: 'AI settings',
  });
  const save = useSaveAISettings();
  const [saving, setSaving] = React.useState(false);
  const [result, setResult] = React.useState<Result>(null);
  const d = card.draft;
  const { update, errors } = settingsChanges(d, s);
  const dirty = card.changes > 0;
  const invalid = Object.keys(errors).length > 0;
  const warning = dirty ? untickedWords(update) : undefined;
  const off = !canWrite;
  const domain = session.domain;

  const setFlag = (k: AIClientKey, f: Flag, v: boolean) =>
    card.set({ clients: { ...d.clients, [k]: { ...d.clients[k], [f]: v } } });
  const setLimit = (k: string, v: string) => card.set({ limits: { ...d.limits, [k]: v } });

  const onSave = () => {
    if (saving || off) return;
    const now = settingsChanges(card.draft, s);
    if (Object.keys(now.errors).length || !Object.keys(now.update).length) return;
    const warnings = saveWarnings(now.update);
    setResult(null);
    void (async () => {
      if (warnings.length && !(await saveAIDialog(warnings))) return;
      setSaving(true);
      try {
        const v = await save.mutateAsync(now.update);
        qc.setQueryData(AI_SETTINGS_KEY, v);
        card.saved(draftOf(v));
        setResult({ saved: true });
        toast.success(AI_SAVED);
      } catch (err) {
        const r = shownRefusal(err);
        setResult(r ? { refusal: r } : null);
      } finally {
        setSaving(false);
      }
    })();
  };

  const box = (k: AIClientKey, label: string, f: Flag) => (
    <input
      type="checkbox"
      data-ai-client={k}
      data-ai-flag={f}
      aria-label={flagLabel(label, f)}
      checked={d.clients[k][f]}
      disabled={off}
      onChange={(e) => setFlag(k, f, e.target.checked)}
      className={BOX}
    />
  );

  const clients = wide ? (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-left text-text-muted">
          <th className="py-1.5 pr-3 font-medium">Client</th>
          <th className="py-1.5 pr-3 font-medium">Keycloak client</th>
          <th className="py-1.5 pr-3 font-medium">Offered</th>
          <th className="py-1.5 font-medium">Portcullis admin MCP</th>
        </tr>
      </thead>
      <tbody>
        {AI_CLIENTS.map(([k, label, id]) => (
          <tr key={k} data-ai-client-row={k} className="border-t border-border">
            <td className="py-2 pr-3">{label}</td>
            <td className="py-2 pr-3">
              <Mono className="text-xs">{id}</Mono>
            </td>
            <td className="py-1 pr-3">
              <span className="inline-flex items-center" style={{ minHeight: 'var(--pc-touch)' }}>
                {box(k, label, 'offered')}
              </span>
            </td>
            <td className="py-1">
              <span className="inline-flex items-center" style={{ minHeight: 'var(--pc-touch)' }}>
                {box(k, label, 'admin')}
              </span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  ) : (
    <div className="divide-y divide-border">
      {AI_CLIENTS.map(([k, label, id]) => (
        <div key={k} data-ai-client-row={k} className="space-y-1 py-2">
          <div className="font-medium">{label}</div>
          <Mono className="block break-all text-xs">{id}</Mono>
          {(['offered', 'admin'] as const).map((f) => (
            <label key={f} className="flex items-center gap-2 text-sm" style={{ minHeight: 'var(--pc-touch)' }}>
              {box(k, label, f)}
              <span>{f === 'offered' ? 'Offered' : 'May use the Portcullis admin MCP'}</span>
            </label>
          ))}
        </div>
      ))}
    </div>
  );

  const resultEl = (
    <div id="ai-settings-result" className="text-sm">
      {result && 'refusal' in result ? (
        <p role="alert" className="text-danger-text">
          {result.refusal.text}
        </p>
      ) : result ? (
        <p role="status" className="text-success-text">
          Saved.
        </p>
      ) : null}
    </div>
  );

  return (
    <SettingsCard
      id="ai-support"
      title="AI support"
      sub={
        <>
          People’s AI assistants (Claude, Claude Code, other MCP clients) use their apps as them, through core’s{' '}
          <Mono>mcp-gate</Mono>. Each app’s AI tab switches it on for that app.
        </>
      }
      footer={
        <div className="space-y-2">
          <CardFooter
            changes={card.changes}
            onSave={onSave}
            onDiscard={card.discard}
            saving={saving}
            stale={card.stale}
            invalid={invalid}
            saveLabel="Save AI settings"
            saveProps={{ 'data-ai-save': '' }}
            extra={
              warning ? (
                <span data-ai-save-warning="" className="text-sm text-warn-text">
                  {warning}
                </span>
              ) : null
            }
          />
          {resultEl}
        </div>
      }
    >
      <form
        id="ai-settings-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          onSave();
        }}
      >
        {!s.gate_present ? (
          <div
            data-ai-no-gate=""
            className="mb-3 rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-text break-words"
          >
            <b>This core has no mcp-gate.</b> The Hub has no usable gate recipient (<Mono>HUB_MCP_GATE_RECIPIENT_FILE</Mono>) or
            gate secret (<Mono>HUB_MCP_GATE_SECRET_FILE</Mono>), so every AI request is refused. These settings are kept and
            apply once the gate is there.
          </div>
        ) : null}

        <MasterSwitch enabled={s.enabled} />

        <Sub id="ai-clients" title="AI clients offered">
          {clients}
          <Note>{CLIENTS_NOTE}</Note>
        </Sub>

        <Sub id="ai-mcp" title="Portcullis MCP">
          {(
            [
              ['portcullis_admin', 'For administrators (', `hub.${domain}/mcp`, ')'],
              ['portcullis_people', 'For people (', `people.${domain}/mcp`, ': their own account and apps)'],
            ] as const
          ).map(([k, before, url, after]) => (
            <label key={k} className="flex items-center gap-2 text-sm" style={{ minHeight: 'var(--pc-touch)' }}>
              <input
                type="checkbox"
                name={k}
                checked={d[k]}
                disabled={off}
                onChange={(e) => card.set({ [k]: e.target.checked } as Partial<AIDraft>)}
                className={BOX}
              />
              <span className="min-w-0 break-words">
                {before}
                <Mono>{url}</Mono>
                {after}
              </span>
            </label>
          ))}
        </Sub>

        <Sub id="ai-connection" title="Connection length">
          <div className="flex flex-wrap gap-4">
            <NumField
              id="ai-idle"
              label="Unused for at most"
              hint={`days (${s.bounds.offline_idle_days.min}–${s.bounds.offline_idle_days.max})`}
              inline
              value={d.offline_idle_days}
              bound={s.bounds.offline_idle_days}
              error={errors['ai-idle']}
              disabled={off}
              onChange={(v) => card.set({ offline_idle_days: v })}
            />
            <NumField
              id="ai-max"
              label="At most"
              hint={`days (${s.bounds.offline_max_days.min}–${s.bounds.offline_max_days.max})`}
              inline
              value={d.offline_max_days}
              bound={s.bounds.offline_max_days}
              error={errors['ai-max']}
              disabled={off}
              onChange={(v) => card.set({ offline_max_days: v })}
            />
          </div>
          <Note>{CONNECTION_NOTE}</Note>
        </Sub>

        <Sub id="ai-limits" title="Rate limits">
          <div className="grid gap-x-4 gap-y-2 md:grid-cols-2">
            {AI_LIMITS.map(([k, label]) => {
              const bound = s.bounds.limits?.[k];
              return (
                <NumField
                  key={k}
                  id={`ai-lim-${k}`}
                  hook={k}
                  label={label}
                  hint={k === 'fanout' && bound ? `at most ${bound.max}` : undefined}
                  value={d.limits[k] ?? ''}
                  bound={bound}
                  error={errors[`ai-lim-${k}`]}
                  disabled={off}
                  onChange={(v) => setLimit(k, v)}
                />
              );
            })}
          </div>
        </Sub>

        <Sub id="ai-origins-block" title="Allowed origins">
          <div className="space-y-1">
            <label htmlFor="ai-origins" className="block text-sm font-medium">
              Browser origins allowed to call
            </label>
            <textarea
              id="ai-origins"
              name="allowed_origins"
              rows={2}
              spellCheck={false}
              value={d.allowed_origins}
              disabled={off}
              aria-describedby="ai-origins-hint"
              onChange={(e) => card.set({ allowed_origins: e.target.value })}
              className={cn(FIELD, 'block h-auto min-h-16 w-full py-2 font-mono')}
            />
            <small id="ai-origins-hint" className="block text-xs text-text-muted">
              One per line, <Mono className="text-xs">{'https://<host>[:port]'}</Mono>. Empty: a request with an Origin header
              is refused; desktop and command-line clients send none.
            </small>
          </div>
        </Sub>

        <div
          data-ai-reach=""
          className="mt-4 rounded-md border border-info/40 bg-info/10 px-3 py-2 text-sm text-text break-words"
        >
          Claude desktop and claude.ai connect from Anthropic’s servers (160.79.104.0/21): <Mono>auth.{domain}</Mono> and
          every app host must be reachable from the internet.
        </div>
      </form>
    </SettingsCard>
  );
}
