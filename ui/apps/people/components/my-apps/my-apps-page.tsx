'use client';

/**
 * people.<domain>'s /my-apps/ (web/myapps.js render() and load(); the
 * mockup's page_): the header with Refresh, the intro, the read-only note
 * while impersonating, the "Connect your AI" card (when there is an AI app
 * or the top-level ai), then one card per app in the answer's order.
 *
 * Refresh refetches both reads ('me-apps', 'me-ai'); a newer read cancels
 * an older one in flight, so only the newest answer draws. A read error is
 * the Hub's text, inline (role="alert").
 */
import * as React from 'react';
import { RefreshCw } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import type { MyAppsView } from '@portcullis/api';
import { Button, EmptyState, Skeleton } from '@portcullis/ui';
import { ME_AI_KEY, refusalText, useMyApps } from '../../lib/my-apps/queries';
import { aiApps } from '../../lib/my-apps/ai';
import { AppCard } from './app-card';
import { ConnectAICard } from './connect-ai-card';
import { ImpersonationNote } from './imp-note';

/** The "Connect your AI" card is drawn (the old hasCard). */
export function hasAICard(view: MyAppsView | undefined): boolean {
  if (!view) return false;
  return !!view.ai || aiApps(view.apps).length > 0;
}

export function MyAppsPage() {
  const qc = useQueryClient();
  const apps = useMyApps();
  const view = apps.data;

  const refresh = () => {
    void apps.refetch({ cancelRefetch: true });
    void qc.refetchQueries({ queryKey: ME_AI_KEY }, { cancelRefetch: true });
  };

  return (
    <section className="space-y-4 p-4 md:p-6" aria-labelledby="ma-title">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h1 id="ma-title" className="text-xl font-semibold">
            My apps
          </h1>
          <p className="text-sm text-text-muted">
            The apps you can open, with your own settings in each and where each comes from
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-ma-act="reload"
          onClick={refresh}
          style={{ minHeight: 'var(--pc-touch)' }}
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Refresh
        </Button>
      </div>
      <p className="ma-intro text-sm">Administrators set most values; the ones with an input are yours to enter.</p>
      <ImpersonationNote ai={hasAICard(view)} />
      {view && hasAICard(view) ? (
        <div data-mai-box="">
          <ConnectAICard view={view} />
        </div>
      ) : null}
      <div data-ma-list="" className="space-y-4">
        {apps.isPending ? (
          <div className="space-y-3" aria-busy="true" aria-label="Loading your apps">
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : apps.isError ? (
          <p role="alert" className="text-sm text-warn-text">
            Could not load your apps: {refusalText(apps.error)}. Try Refresh.
          </p>
        ) : (view?.apps || []).length === 0 ? (
          <EmptyState title="No apps yet" description="No apps are available to you yet." headingLevel={2} />
        ) : (
          (view?.apps || []).map((a) => <AppCard key={a.id} app={a} fa={view?.fresh_auth} />)
        )}
      </div>
    </section>
  );
}
