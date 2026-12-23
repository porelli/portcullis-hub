'use client';

/**
 * <ComposeLayers id name>: the instance's compose layers (the old
 * loadExpert / saveUserOverride / restartApp), passed to compose in this
 * order, later wins:
 *
 * 1. the template's compose.yml, read-only (folded);
 * 2. the Hub override, generated from Settings, read-only (folded);
 * 3. your custom override (open): its rules, a textarea, *Save override*
 *    (PUT /api/templates/compose/{id} {user_override}) and, for an enabled
 *    app, *Restart app…* (asks, then POST /api/templates/restart/{id} and
 *    the progress sheet on its operation).
 *
 * The `docker compose -f …` line of the three files is above them. A
 * refused save stays in [data-x-override-msg] until the next save. An
 * edited override makes leaving ask.
 */
import * as React from 'react';
import { ChevronRight, RefreshCw } from 'lucide-react';
import { api, unwrap, type AsyncOp, type OverrideSaved } from '@portcullis/api';
import { Button, Mono, confirm, useCanWrite } from '@portcullis/ui';
import { loadFailed, useCompose } from '../../lib/expert/queries';
import { useLeaveGuard } from '../instance/leave-guard';
import { useOpProgress } from '../op/op-progress-context';

/** The old restart confirm's words (DRIFT_ACTIONS.restart). */
export const RESTART_CONFIRM = 'Restart %s (every container stops, the selected ones start again)?';

const preClass = 'max-h-96 overflow-auto rounded bg-surface-2 p-3 font-mono text-xs whitespace-pre';

function Layer({
  kind,
  title,
  note,
  warn,
  open,
  children,
}: {
  kind: 'compose' | 'hub' | 'custom';
  title: string;
  note: string;
  warn?: boolean;
  open?: boolean;
  children: React.ReactNode;
}) {
  return (
    <details data-x-layer={kind} open={open} className="group rounded-lg border border-border bg-surface">
      <summary className="flex min-h-[var(--pc-touch)] cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2">
        <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 transition-transform group-open:rotate-90" />
        <span className="font-medium">{title}</span>
        <span className={'text-sm ' + (warn ? 'text-warn-text' : 'text-text-muted')}>{note}</span>
      </summary>
      <div className="space-y-3 px-4 pb-4">{children}</div>
    </details>
  );
}

type Msg = { text: string; refused: boolean };

export function ComposeLayers({ id, name }: { id: string; name?: string }) {
  const compose = useCompose(id);
  const canWrite = useCanWrite();
  const progress = useOpProgress();
  // What the admin typed (null: the stored override, untouched).
  const [draft, setDraft] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [restarting, setRestarting] = React.useState(false);
  const [msg, setMsg] = React.useState<Msg | null>(null);

  const stored = compose.data?.user_override ?? '';
  const dirty = draft !== null && draft !== stored;
  useLeaveGuard('compose:' + id, dirty, name || id);

  if (compose.error) {
    return (
      <div data-x-compose="">
        <p role="alert" className="text-sm text-danger-text">
          {loadFailed(compose.error)}
        </p>
      </div>
    );
  }
  const c = compose.data;
  if (!c) {
    return (
      <div data-x-compose="">
        <p className="text-sm text-text-muted">Loading…</p>
      </div>
    );
  }

  const save = async () => {
    if (saving) return;
    const user_override = draft ?? stored;
    setSaving(true);
    try {
      const r = await unwrap<OverrideSaved>(
        await api.PUT('/api/templates/compose/{id}', { params: { path: { id } }, body: { user_override } })
      );
      setMsg({
        text: (r.status === 'removed' ? 'Removed' : 'Saved') + (r.restart_required ? ' — restart to apply' : ' — applies when the app is enabled'),
        refused: false,
      });
      await compose.refetch();
      setDraft(null);
    } catch (err) {
      // Stays until the next save: the reason matters.
      setMsg({ text: 'Not saved: ' + ((err as Error).message || 'Error'), refused: true });
    } finally {
      setSaving(false);
    }
  };

  const restart = async () => {
    if (restarting) return;
    setRestarting(true);
    let opId = '';
    try {
      const [before, after] = RESTART_CONFIRM.split('%s');
      const ok = await confirm({
        title: 'Restart ' + id + '?',
        body: (
          <p>
            {before}
            <Mono>{id}</Mono>
            {after}
          </p>
        ),
        confirmLabel: 'Restart',
        onApprove: async () => {
          const op = await unwrap<AsyncOp>(await api.POST('/api/templates/restart/{id}', { params: { path: { id } } }));
          opId = op.op_id;
        },
      });
      if (ok && opId) progress.open(id, opId);
    } finally {
      setRestarting(false);
    }
  };

  const services = c.services || [];
  return (
    <div data-x-compose="" className="space-y-3">
      <Mono data-x-files="" className="block break-all text-xs text-text-muted">
        {['docker compose', ...(c.files || []).map((f) => '-f ' + f)].join(' ')}
      </Mono>
      <Layer kind="compose" title="1. compose.yml" note="template — read-only (from the template source; updated by Sync)">
        <pre className={preClass}>{c.compose || ''}</pre>
      </Layer>
      <Layer kind="hub" title="2. Hub override" note="generated from Settings — read-only, regenerated before every start">
        {c.hub_override_error && (
          <p className="text-sm text-danger-text">Cannot render: {c.hub_override_error}</p>
        )}
        <pre className={preClass}>{c.hub_override || '# (nothing: no Settings need an override)'}</pre>
      </Layer>
      <Layer
        kind="custom"
        title="3. Custom override"
        note="yours — applied last, kept across template updates; restart to apply"
        warn
        open
      >
        <details className="text-sm">
          <summary className="flex min-h-[var(--pc-touch)] cursor-pointer items-center">What a custom override may contain</summary>
          <ul className="list-disc space-y-1 pl-5 text-text-muted">
            {(c.rules || []).map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </details>
        <textarea
          data-x-override=""
          aria-label="Custom override"
          spellCheck={false}
          readOnly={!canWrite}
          rows={8}
          className="min-h-32 w-full rounded border border-border bg-surface p-3 font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          placeholder={'services:\n  ' + (services[0] || 'app') + ':\n    environment:\n      LOG_LEVEL: debug'}
          value={draft ?? stored}
          onChange={(e) => setDraft(e.target.value)}
        />
        <div className="flex flex-wrap items-center gap-3">
          <Button write size="sm" data-x-save-override="" disabled={saving} onClick={() => void save()}>
            Save override
          </Button>
          {c.enabled && (
            <Button write variant="outline" size="sm" data-x-restart="" disabled={restarting} onClick={() => void restart()}>
              <RefreshCw aria-hidden="true" className="h-4 w-4" />
              Restart app…
            </Button>
          )}
          <span
            data-x-override-msg=""
            role={msg?.refused ? 'alert' : undefined}
            className={'text-sm ' + (msg?.refused ? 'text-danger-text' : '')}
          >
            {msg?.text}
          </span>
        </div>
      </Layer>
    </div>
  );
}
