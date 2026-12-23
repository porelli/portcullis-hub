'use client';

/**
 * <AITab instanceId isRunning>: The AI tab that reads /api/instances/{id}/ai and shows companions, providers, and activity.
 */
import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type InstanceAIView, type ProviderView } from '@portcullis/api';
import { EmptyState } from '@portcullis/ui';
import { CompanionCard } from './companion-card';
import { AIProvidersCard } from './ai-providers-card';
import { AIActivity } from './ai-activity';

interface AITabProps {
  instanceId: string;
  isRunning: boolean;
}

function UnsupportedView({ view }: { view: any }) {
  const [providers, setProviders] = React.useState<ProviderView[]>([]);

  React.useEffect(() => {
    if (view.provider_kinds && view.provider_kinds.length > 0) {
      // Fetch available providers
      api.GET('/api/ai/providers').then((response) => {
        if (response.data) {
          setProviders(response.data.providers || []);
        }
      });
    }
  }, [view.provider_kinds]);

  return (
    <div data-ai-unsupported="" className="space-y-4">
      <div className="rounded-lg border border-border bg-surface p-4">
        <h3 className="text-base font-semibold">Not available for this app</h3>
        <p className="mt-2 text-sm text-text-muted">{view.why}</p>
      </div>

      {view.alternative && (
        <div className="rounded-lg border border-border bg-surface p-4">
          <h3 className="text-base font-semibold">An alternative not vetted by Portcullis</h3>
          <p className="mt-2 text-sm text-text-muted">
            Portcullis doesn&apos;t run it or check what it does.
          </p>
          <a
            href={view.alternative.url}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-2 inline-block text-sm underline hover:no-underline"
          >
            {view.alternative.label}
          </a>
        </div>
      )}

      {providers.length > 0 && (
        <div className="rounded-lg border border-border bg-surface p-4">
          <h3 className="text-base font-semibold">Compatible model providers</h3>
          <ul className="mt-2 space-y-1 text-sm">
            {providers.map((p) => (
              <li key={p.name}>
                {p.label} ({p.kind})
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function AIOffWarning() {
  return (
    <div data-ai-greyed="" className="rounded-lg border border-border bg-surface p-4">
      <p className="text-sm">
        AI support is off on this Portcullis: the switches are greyed out.{' '}
        <a data-ai-goto-settings="" href="/settings/?section=ai" className="underline hover:no-underline">
          Settings → AI
        </a>
      </p>
    </div>
  );
}

export function AITab({ instanceId, isRunning }: AITabProps) {
  const queryClient = useQueryClient();

  const { data: view, error } = useQuery({
    queryKey: ['instance-ai', instanceId],
    queryFn: async () => {
      const response = await api.GET('/api/instances/{id}/ai', {
        params: { path: { id: instanceId } },
      });
      if (response.error) throw new Error(response.error.error || 'Failed to load AI view');
      return response.data!;
    },
  });

  const handleUpdate = async () => {
    await queryClient.invalidateQueries({ queryKey: ['instance-ai', instanceId] });
  };

  const handleProvidersUpdate = async (providers: string[]) => {
    // TODO: Call PUT /api/instances/{id}/ai with {providers}
    await handleUpdate();
  };

  if (error) {
    return <EmptyState title="Failed to load AI settings" description={error.message} />;
  }

  if (!view) {
    return <EmptyState title="Loading…" />;
  }

  if (view.unsupported) {
    return <UnsupportedView view={view} />;
  }

  const aiEnabled = !view.master_off;

  return (
    <div data-ai-tab={instanceId} className="space-y-4">
      {!aiEnabled && <AIOffWarning />}

      {/* Model providers */}
      {view.provider_kinds && Object.keys(view.provider_kinds).length > 0 && (
        <div className="text-sm text-text-muted">
          Model provider selection: {Object.values(view.provider_kinds).join(', ')}
        </div>
      )}

      {/* Companions */}
      {view.companions &&
        view.companions.map((companion: any) => (
          <CompanionCard
            key={companion.name}
            companion={companion}
            instanceId={instanceId}
            isRunning={isRunning}
            onUpdate={handleUpdate}
          />
        ))}

      {/* Activity */}
      {aiEnabled && <AIActivity instanceId={instanceId} />}
    </div>
  );
}
