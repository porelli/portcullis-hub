'use client';

/**
 * <AITab inst>: the instance's AI tab (the old loadAITab / aiTabHtml;
 * instance-tabs.html's AI and AI-unsupported frames). It reads GET
 * /api/instances/{id}/ai. Supported: the greyed note (AI off on this
 * Portcullis, or refused), the restart note while the app runs, a card
 * per companion and the recent activity (its own read: an error there
 * stays in its card). Unsupported: why, the unvetted alternative, and for
 * an AI page (provider_kinds) its model provider selection, which reads
 * GET /api/ai/providers.
 */
import * as React from 'react';
import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import type { InstanceAIResult, InstanceView } from '@portcullis/api';
import { Mono, Skeleton } from '@portcullis/ui';
import { greyedReason, isRunning, restartWarning, safeHttps } from '../../lib/ai/model';
import { instanceHref } from '../../lib/updates/format';
import { AIActivity } from './ai-activity';
import { aiKey, useInstanceAI, viewOf } from './ai-api';
import { AIProvidersCard } from './ai-providers-card';
import { CompanionCard } from './companion-card';

function OffNote() {
  return (
    <p data-ai-greyed="" className="rounded-md border border-warn/60 p-3 text-sm text-warn-text">
      AI support is off on this Portcullis: the switches are greyed out.{' '}
      <Link data-ai-goto-settings="" className="underline" href="/settings/?section=ai">
        Settings → AI
      </Link>
    </p>
  );
}

export function AITab({ inst }: { inst: InstanceView }) {
  const id = inst.id;
  const { data: v, error } = useInstanceAI(id);
  const queryClient = useQueryClient();
  const running = isRunning(inst);
  const onSaved = (res: InstanceAIResult) => queryClient.setQueryData(aiKey(id), viewOf(res));

  let body: React.ReactNode;
  if (error) {
    body = (
      <p role="alert" className="text-sm text-danger-text">
        {error.message || "The AI settings can't be read right now."}
      </p>
    );
  } else if (!v) {
    body = <Skeleton className="h-32" />;
  } else if (v.unsupported) {
    const a = v.alternative;
    body = (
      <div className="max-w-3xl space-y-3">
        <section className="space-y-2 rounded-lg border border-border bg-surface p-4">
          <h2 className="text-base font-semibold">AI support</h2>
          <p data-ai-unsupported="" className="text-sm">
            Not available for this app: {v.unsupported}
          </p>
          {a && (a.name || a.source) && (
            <p data-ai-alternative="" className="break-words text-sm">
              An alternative <b>not vetted by Portcullis</b>: {a.name}
              {a.source && (
                <>
                  {' — '}
                  {safeHttps(a.source) ? (
                    <a className="underline" href={a.source} target="_blank" rel="noopener noreferrer">
                      {a.source} ↗
                    </a>
                  ) : (
                    <Mono className="break-all">{a.source}</Mono>
                  )}
                </>
              )}
              {a.note && ' (' + a.note + ')'}. Portcullis doesn&apos;t run it or check what it does.
            </p>
          )}
        </section>
        {v.provider_kinds && <AIProvidersCard id={id} view={v} running={running} onSaved={onSaved} />}
        {v.master_off && <OffNote />}
      </div>
    );
  } else {
    const greyed = greyedReason(v);
    const note = restartWarning(inst, v);
    body = (
      <div className="space-y-3">
        {v.master_off ? (
          <OffNote />
        ) : (
          v.refused && (
            <p data-ai-greyed="" className="rounded-md border border-warn/60 p-3 text-sm text-warn-text">
              AI support can&apos;t be switched on: {v.refused}.{' '}
              <Link className="underline" href={instanceHref(id, 'settings')}>
                Open the app&apos;s settings
              </Link>{' '}
              to change its access policy.
            </p>
          )
        )}
        {note && (
          <p data-ai-restart-note="" className="rounded-md border border-info/60 p-3 text-sm">
            {note}
          </p>
        )}
        <div className="grid gap-3 lg:grid-cols-2">
          <div className="min-w-0 space-y-3">
            {(v.companions || []).map((c) => (
              <CompanionCard key={c.name} id={id} view={v} c={c} greyed={greyed} running={running} onSaved={onSaved} />
            ))}
          </div>
          <div className="min-w-0">
            <AIActivity id={id} />
          </div>
        </div>
      </div>
    );
  }

  return <div data-ai-tab={id}>{body}</div>;
}
