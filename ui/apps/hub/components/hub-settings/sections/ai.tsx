'use client';

/**
 * The AI section (Plan 7e; the contract is in ../sections.tsx). Old mount
 * root: #ai-root.
 *
 * Inside #ai-root, in order: the sr-only h2 "AI" (the frame has none),
 * <JumpLinks> to the cards and the AI support card's blocks (AI_JUMPS),
 * <AISupportCard> (id="ai-support"), then <ProvidersCard>
 * (id="ai-providers"), whose Add and Edit… open <ProviderSheet> (was
 * #ai-modal) for an add or that provider.
 *
 * The two reads load and fail on their own: a failed GET /api/ai/settings
 * shows "The AI settings couldn't be loaded: <status> <message>." with
 * Try again in the card's place, and GET /api/ai/providers is read either
 * way (its own card shows its own failure). The status line is
 * aiStatusLine(settings, providers) (the providers part once they have
 * loaded); with the settings failed it says so, with the providers'
 * count once they have loaded.
 *
 * The deep link (?provider=&field=) is read once by useSectionQuery, which
 * also replaces the URL with sectionHref('ai'). Once both reads have
 * answered, providerDeepLink decides: that provider's sheet with that
 * secret focused and flashed, or its note in #ai-providers-result (Review
 * Focus 3).
 */
import * as React from 'react';
import { QueryClientContext } from '@tanstack/react-query';
import type { ProviderView } from '@portcullis/api';
import { Skeleton } from '@portcullis/ui';
import { providerDeepLink } from '../ai/deep-link';
import { AINote, ProviderSheet } from '../ai/provider-sheet';
import type { SectionProps } from '../sections';
import { JumpLinks, type JumpItem } from '../jump-links';
import { useSectionStatus } from '../section-status';
import { useSectionQuery } from '../section-query';
import { AISupportCard } from '../ai/ai-support-card';
import { AILoadError } from '../ai/load-error';
import { ProvidersCard } from '../ai/providers-card';
import { aiStatusLine, providersWords } from '../../../lib/hub-settings/ai/model';
import { useAIProviders, useAISettings } from '../../../lib/hub-settings/ai/queries';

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

/** What the provider sheet (Task 6) shows: an add, or the edit of a provider; null: closed. */
export type ProviderSheetTarget = { mode: 'add' } | { mode: 'edit'; name: string } | null;

export function AiSection(props: SectionProps) {
  // The app always has the provider. Only the shell's registry test renders
  // without one (the root only): a temporary guard until Plan 7d wraps that
  // test in a QueryClientProvider.
  const qc = React.useContext(QueryClientContext);
  if (!qc) return <div id="ai-root" />;
  return <AiBody {...props} />;
}

function AiBody({ query }: SectionProps) {
  // The deep link (?provider=&field=), read once; the URL is already sectionHref('ai').
  const link = useSectionQuery('ai', query);
  const settings = useAISettings();
  const providers = useAIProviders();
  const list = providers.data?.providers;
  const kinds = providers.data?.kinds;
  // The provider sheet's target, and the deep link's field to focus in it.
  const [sheet, setSheet] = React.useState<ProviderSheetTarget>(null);
  const [focusField, setFocusField] = React.useState<string | undefined>();
  const [linkNote, setLinkNote] = React.useState<string | undefined>();
  const openAdd = React.useCallback(() => setSheet({ mode: 'add' }), []);
  const openEdit = React.useCallback((p: ProviderView) => setSheet({ mode: 'edit', name: p.name }), []);
  const closeSheet = React.useCallback(() => {
    setSheet(null);
    setFocusField(undefined);
  }, []);

  // The deep link acts once, when both reads have answered (Review Focus 3):
  // state set while rendering, guarded by linked (React's "adjust state
  // when a prop changes" pattern, no effect).
  const [linked, setLinked] = React.useState(false);
  if (!linked && list && !settings.isPending) {
    setLinked(true);
    const r = providerDeepLink(link, list);
    if (r.note) setLinkNote(r.note);
    else if (r.open) {
      setFocusField(r.open.field);
      setSheet({ mode: 'edit', name: r.open.provider });
    }
  }

  const edited = sheet?.mode === 'edit' ? list?.find((p) => p.name === sheet.name) : undefined;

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
        <AILoadError
          what={SETTINGS_LOAD_FAILED}
          hook="settings"
          error={settings.error}
          onRetry={() => void settings.refetch()}
        />
      ) : (
        <Skeleton data-ai-loading="" className="h-48 w-full" />
      )}
      <ProvidersCard
        providers={list}
        kinds={providers.data?.kinds}
        error={providers.error}
        onRetry={() => void providers.refetch()}
        onAdd={openAdd}
        onEdit={openEdit}
        note={
          linkNote ? (
            <AINote data-ai-link-note="">{linkNote}</AINote>
          ) : null
        }
      />
      {kinds && (sheet?.mode === 'add' || edited) ? (
        <ProviderSheet provider={edited} kinds={kinds} focusField={focusField} onClose={closeSheet} />
      ) : null}
    </div>
  );
}
