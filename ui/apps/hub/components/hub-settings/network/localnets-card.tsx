'use client';

/**
 * <LocalNetsCard>: Settings → Network → Local networks (was web/folders.js
 * 667–736). The CIDR list in #ln-text, one per line, with the server's
 * per-line notes (the old client-side cidrNote is not ported: every note
 * comes from the server):
 *
 *   - clean: the view's own notes; edited: the newest
 *     POST /api/settings/local-networks/check answer (useLocalNetsCheck
 *     drops an older answer that arrives late). While impersonating no
 *     check is sent (it would answer 403): the stored notes stay. A failed
 *     check (400, 5xx) shows no notes but its error (data-ln-check-error),
 *     and Save stays on: the server judges the list on Save (R22);
 *   - Save (7.0's CardFooter) is off while the newest check is pending or
 *     has a bad note ("Fix the line marked in red first"), Review Focus 4;
 *   - Save PUTs {networks: lines} (trimmed, empty lines dropped, as the old
 *     UI sent them); Reset to defaults asks nothing and PUTs
 *     {networks: null}. The result line (data-ln-result) says so, or shows
 *     the refusal (role="alert") and keeps the text. Both invalidate the
 *     local networks, the doctor and the Settings counts.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, XCircle } from 'lucide-react';
import { api, unwrap, type LocalNetNote, type LocalNetworksView } from '@portcullis/api';
import { Button, Mono, cn, useCanWrite } from '@portcullis/ui';
import { SettingsCard } from '../settings-card';
import { CardFooter } from '../card-footer';
import { SectionError } from '../../access/section-error';
import { useCardDraft } from '../../../lib/hub-settings/draft';
import { refusalOf } from '../../../lib/hub-settings/refusal';
import { invalidateSettingsCounts } from '../../../lib/hub-settings/attention';
import { noteSeverity } from '../../../lib/hub-settings/network/model';
import { LOCAL_NETWORKS_KEY, useLocalNetsCheck, useLocalNetworks } from '../../../lib/hub-settings/network/queries';

const SUB =
  'Your LAN and VPN ranges. The doctor judges LAN-only ports (file sharing, discovery) against them, and Rebind… only accepts an address inside them. Each worker server has its own list (Settings → Servers).';

export const SAVED_TEXT = 'Saved. The doctor uses these from its next run.';
export const RESET_TEXT = 'Back to the defaults. The doctor uses these from its next run.';
export const FIX_RED = 'Fix the line marked in red first';

/** The lines as Save sends them (the old netLines): trimmed, empty ones dropped. */
export function netLines(text: string): string[] {
  return text
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
}

/** What a failed /check says near the notes (the error's own words, then that Save checks). */
export function checkFailedText(err: unknown): string {
  const why = refusalOf(err).text.trim().replace(/\.+$/, '');
  return `The lines couldn't be checked: ${why}. Save checks them.`;
}

const textOf = (v: LocalNetworksView) => (v.networks ?? []).join('\n');

export function LocalNetsCard() {
  const q = useLocalNetworks();
  let body: React.ReactNode;
  if (q.isError) body = <SectionError what="local networks" error={q.error} onRetry={() => void q.refetch()} />;
  else if (!q.data) body = <p className="text-sm text-text-muted">Loading the local networks…</p>;
  else return <LocalNetsForm view={q.data} />;
  return (
    <SettingsCard id="localnets" title="Local networks" sub={SUB}>
      {body}
    </SettingsCard>
  );
}

type Result = { ok: true; text: string } | { ok: false; text: string };

function NoteList({ notes }: { notes: LocalNetNote[] }) {
  if (notes.length === 0) return null;
  return (
    <ul className="mt-2 space-y-1 text-sm">
      {notes.map((n, i) => {
        const bad = noteSeverity(n) === 'bad';
        const Icon = bad ? XCircle : AlertTriangle;
        return (
          <li
            key={`${n.index}:${n.code}:${i}`}
            {...(n.code === 'broad' ? { 'data-ln-broad': '' } : {})}
            className={cn('flex items-start gap-1.5', bad ? 'text-danger-text' : 'text-warn-text')}
          >
            <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {n.index >= 0 && n.line !== '' ? (
                <>
                  <Mono>{n.line}</Mono>: {n.text}
                </>
              ) : (
                n.text
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function LocalNetsForm({ view }: { view: LocalNetworksView }) {
  const qc = useQueryClient();
  const canWrite = useCanWrite();
  const d = useCardDraft({ text: textOf(view) }, { guardKey: 'settings-localnets', guardName: 'Local networks' });
  const [saving, setSaving] = React.useState(false);
  const [result, setResult] = React.useState<Result | null>(null);
  const hintId = React.useId();
  const notesId = React.useId();

  const text = d.draft.text;
  const lines = React.useMemo(() => netLines(text), [text]);
  const dirty = d.changes > 0;
  // While impersonating /check answers 403: send none, keep the stored notes.
  const checking = dirty && canWrite;
  const check = useLocalNetsCheck(lines, checking);
  const fromCheck = checking && !check.error;
  // Final review M3: a failed check (400: too many or too long lines; 5xx)
  // shows its error and no notes: the stored list's notes belong to the old
  // text. Save stays on (R22: the server judges the list on Save).
  const checkError = checking && check.error ? checkFailedText(check.error) : null;
  const notes = fromCheck ? check.notes : checking ? [] : view.notes ?? [];
  const bad = fromCheck && check.notes.some((n) => noteSeverity(n) === 'bad');
  const blocked = checking && (check.pending || bad);

  const write = async (networks: string[] | null) => {
    setSaving(true);
    try {
      const v = await unwrap<LocalNetworksView>(await api.PUT('/api/settings/local-networks', { body: { networks } }));
      qc.setQueryData(LOCAL_NETWORKS_KEY, v);
      d.saved({ text: textOf(v) });
      setResult({ ok: true, text: networks === null ? RESET_TEXT : SAVED_TEXT });
    } catch (err) {
      setResult({ ok: false, text: refusalOf(err).text });
    } finally {
      setSaving(false);
      await Promise.all([
        qc.invalidateQueries({ queryKey: LOCAL_NETWORKS_KEY }),
        qc.invalidateQueries({ queryKey: ['doctor'] }),
        invalidateSettingsCounts(qc),
      ]);
    }
  };

  const hint =
    'One CIDR per line, at most 64. ' +
    (view.default ? 'These are the defaults.' : 'Your own list (not the defaults).') +
    ' Loopback always counts as local.';

  return (
    <SettingsCard
      id="localnets"
      title="Local networks"
      sub={SUB}
      footer={
        <CardFooter
          changes={d.changes}
          onSave={() => void write(lines)}
          onDiscard={d.discard}
          saving={saving}
          stale={d.stale}
          invalid={blocked}
          words={dirty && bad ? FIX_RED : undefined}
          saveProps={{ 'data-ln-save': '' }}
          extra={
            <Button
              write
              data-ln-reset=""
              type="button"
              variant="ghost"
              size="sm"
              disabled={view.default || saving}
              onClick={() => void write(null)}
            >
              Reset to defaults
            </Button>
          }
        />
      }
    >
      <div className="field max-w-lg space-y-1">
        <label htmlFor="ln-text" className="text-sm font-medium">
          Local networks
        </label>
        <textarea
          id="ln-text"
          data-ln-text=""
          spellCheck={false}
          rows={4}
          value={text}
          aria-describedby={`${hintId} ${notesId}`}
          aria-invalid={bad ? true : undefined}
          onChange={(e) => d.set({ text: e.target.value })}
          className="w-full rounded border border-border bg-surface px-2 py-1 font-mono text-sm"
        />
        <p id={hintId} className="text-xs text-text-muted">
          {hint}
        </p>
        <div id={notesId} data-ln-notes="" aria-live="polite">
          <NoteList notes={notes} />
          {checkError && !check.pending ? (
            <p data-ln-check-error="" className="mt-2 flex items-start gap-1.5 text-sm text-warn-text">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 [overflow-wrap:anywhere]">{checkError}</span>
            </p>
          ) : null}
        </div>
      </div>
      <div data-ln-result="" className="mt-2 text-sm">
        {result ? (
          result.ok ? (
            <p role="status" className="text-success-text">
              {result.text}
            </p>
          ) : (
            <p role="alert" className="text-danger-text">
              {result.text}
            </p>
          )
        ) : null}
      </div>
    </SettingsCard>
  );
}
