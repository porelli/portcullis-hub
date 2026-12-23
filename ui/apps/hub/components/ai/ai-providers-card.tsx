'use client';

/**
 * <AIProvidersCard id view running>: an AI page's model provider
 * selection (the old aiProvidersSelHtml / saveAIProviders;
 * instance-tabs.html's AI-unsupported frame). It reads GET
 * /api/ai/providers and lists the providers of a kind the page supports,
 * each with its kind and where its requests go; a "one" kind takes at
 * most one (the Hub refuses two). Save… asks first while the app is
 * running (saving restarts it), then PUTs {providers}: a 200 answers the
 * tab, a 202 opens the operation's sheet.
 */
import * as React from 'react';
import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import type { InstanceAIResult, InstanceAIView } from '@portcullis/api';
import { Button, Mono, confirm, toast } from '@portcullis/ui';
import { AI_KIND_LABEL, providerChoices, providerReach } from '../../lib/ai/model';
import { useOpProgress } from '../op/op-progress-context';
import { putAI, useAIProviders } from './ai-api';
import { SaveResult, type Result } from './save-result';

export function AIProvidersCard({
  id,
  view,
  running,
  onSaved,
}: {
  id: string;
  view: InstanceAIView;
  running: boolean;
  onSaved: (res: InstanceAIResult) => void;
}) {
  const providers = useAIProviders(true);
  const queryClient = useQueryClient();
  const progress = useOpProgress();
  const headingId = React.useId();
  const [sel, setSel] = React.useState<string[]>(view.providers || []);
  const [busy, setBusy] = React.useState(false);
  const [result, setResult] = React.useState<Result | null>(null);

  const kinds = view.provider_kinds || {};
  const { usable, gone } = providerChoices(view, providers.data || []);
  const canSave = (usable.length > 0 || sel.length > 0) && !busy;

  const toggle = (name: string, on: boolean) =>
    setSel((prev) => (on ? (prev.includes(name) ? prev : [...prev, name]) : prev.filter((n) => n !== name)));

  const save = async () => {
    // Only the offered ones are sent: saving drops those no longer offered.
    const chosen = sel.filter((n) => usable.some((p) => p.name === n));
    if (
      running &&
      !(await confirm({
        title: 'Save the model providers?',
        body: 'The app is running: saving its model providers restarts it.',
        confirmLabel: 'Save',
      }))
    )
      return;
    setBusy(true);
    setResult(null);
    try {
      const r = await putAI(id, { providers: chosen });
      if (r.kind === 'op') {
        progress.open(r.op.instance || id, r.op.op_id);
        void queryClient.invalidateQueries({ queryKey: ['instance-ai', id] });
        return;
      }
      onSaved(r.res);
      setSel(r.res.providers || []);
      setResult({ ok: true, text: 'Saved' + (r.res.restarts ? ': the app restarts with them.' : '.'), warnings: r.res.warnings });
      toast.success('Model providers of ' + id + ' saved.');
    } catch (err) {
      setResult({ ok: false, text: (err as Error).message || 'Failed' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section data-ai-providers-sel="" aria-labelledby={headingId} className="min-w-0 space-y-3 rounded-lg border border-border bg-surface p-4">
      <h2 id={headingId} className="text-base font-semibold">
        AI page: model providers
      </h2>
      {providers.error && (
        <p role="alert" className="text-sm text-danger-text">
          {providers.error.message || "the providers can't be read right now"}
        </p>
      )}
      {providers.data && !usable.length && (
        <p className="text-sm text-text-muted">
          No model provider of a kind this AI page supports ({Object.keys(kinds).sort().join(', ')}). Add one in{' '}
          <Link data-ai-goto-settings="" className="underline" href="/settings/?section=ai">
            Settings → AI
          </Link>
          .
        </p>
      )}
      {usable.length > 0 && (
        <div className="space-y-1">
          {usable.map((p) => (
            <label key={p.name} className="flex items-start gap-2 text-sm" style={{ minHeight: 'var(--pc-touch)' }}>
              <input
                type="checkbox"
                data-ai-prov-sel=""
                value={p.name}
                checked={sel.includes(p.name)}
                onChange={(e) => toggle(p.name, e.target.checked)}
                className="mt-1 h-5 w-5 shrink-0"
              />
              <span className="min-w-0 break-words">
                <b>{p.label || p.name}</b> <Mono className="text-xs">{p.name}</Mono> · {AI_KIND_LABEL[p.kind] || p.kind}
                {kinds[p.kind] === 'one' && ' (at most one of this kind)'}
                <span className="block text-xs text-text-muted">{providerReach(p)}</span>
              </span>
            </label>
          ))}
        </div>
      )}
      {gone.length > 0 && (
        <p className="text-sm text-text-muted">
          Selected but not offered (deleted, or a kind it no longer supports):{' '}
          {gone.map((n, i) => (
            <React.Fragment key={n}>
              {i > 0 && ', '}
              <Mono className="text-xs">{n}</Mono>
            </React.Fragment>
          ))}
          . Saving drops them.
        </p>
      )}
      <p className="text-sm text-text-muted">
        Everyone who can open this AI page can use every provider selected for it.
        {running && ' The app is running: saving restarts it.'}
      </p>
      <div>
        <Button write type="button" size="sm" data-ai-prov-sel-save="" disabled={!canSave} onClick={() => void save()}>
          Save…
        </Button>
      </div>
      <SaveResult result={result} />
    </section>
  );
}
