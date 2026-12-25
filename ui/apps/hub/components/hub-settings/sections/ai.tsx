'use client';

/**
 * The AI section (Plan 7e; the contract is in ../sections.tsx). Old mount
 * root: #ai-root.
 *
 * Inside #ai-root, in order: the sr-only h2 "AI" (the frame has none),
 * <JumpLinks> to the cards and the AI support card's blocks (AI_JUMPS),
 * <AISupportCard> (id="ai-support"), then the model providers card
 * (Task 5, id="ai-providers").
 *
 * The two reads load and fail on their own: a failed GET /api/ai/settings
 * shows "The AI settings couldn't be loaded: <status> <message>." with
 * Try again in the card's place, and GET /api/ai/providers is read either
 * way (its own card shows its own failure). The status line is
 * aiStatusLine(settings, providers) (the providers part once they have
 * loaded); with the settings failed it says so, with the providers'
 * count once they have loaded.
 *
 * The deep link (?provider=&field=, Task 6) is read once by
 * useSectionQuery, which also replaces the URL with sectionHref('ai').
 */
import * as React from 'react';
import { Button, Skeleton } from '@portcullis/ui';
import type { SectionProps } from '../sections';
import { JumpLinks, type JumpItem } from '../jump-links';
import { useSectionStatus } from '../section-status';
import { useSectionQuery } from '../section-query';
import { AISupportCard } from '../ai/ai-support-card';
import { aiStatusLine, providersWords } from '../../../lib/hub-settings/ai/model';
import { useAIProviders, useAISettings } from '../../../lib/hub-settings/ai/queries';
import { loadErrorWords } from '../../../lib/hub-settings/signin/model';

export const AI_JUMPS: readonly JumpItem[] = [
  { id: 'ai-support', label: 'AI support' },
  { id: 'ai-clients', label: 'Clients' },
  { id: 'ai-mcp', label: 'Portcullis MCP' },
  { id: 'ai-connection', label: 'Connection length' },
  { id: 'ai-limits', label: 'Rate limits' },
  { id: 'ai-origins-block', label: 'Allowed origins' },
  { id: 'ai-providers', label: 'Model providers' },
];

export const SETTINGS_LOAD_FAILED = "The AI settings couldn't be loaded";

function LoadError({ error, onRetry }: { error: Error; onRetry: () => void }) {
  return (
    <div
      role="alert"
      data-ai-load-error="settings"
      className="flex flex-wrap items-center gap-2 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm"
    >
      <span className="min-w-0 break-words">
        {SETTINGS_LOAD_FAILED}: {loadErrorWords(error)}.
      </span>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

export function AiSection({ query }: SectionProps) {
  // Task 6 acts on the deep link (?provider=&field=); read once here.
  const _link = useSectionQuery('ai', query);
  const settings = useAISettings();
  const providers = useAIProviders();
  const list = providers.data?.providers;

  useSectionStatus(
    settings.data
      ? aiStatusLine(settings.data, list)
      : settings.isError
        ? [SETTINGS_LOAD_FAILED, ...(list ? [providersWords(list.length)] : [])].join(' · ')
        : undefined
  );

  return (
    <div id="ai-root" className="min-w-0 space-y-4">
      <h2 className="sr-only">AI</h2>
      <JumpLinks items={AI_JUMPS} />
      {settings.data ? (
        <AISupportCard s={settings.data} />
      ) : settings.error ? (
        <LoadError error={settings.error} onRetry={() => void settings.refetch()} />
      ) : (
        <Skeleton data-ai-loading="" className="h-48 w-full" />
      )}
      {/* Task 5: <ProvidersCard> (id="ai-providers") goes here, from useAIProviders() above. */}
    </div>
  );
}
