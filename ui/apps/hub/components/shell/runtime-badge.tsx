'use client';

/**
 * <RuntimeBadge>: the header's engine pill (#runtime-badge, as the old
 * Hub's title had it): "Docker", "Podman" or "Kubernetes" from GET
 * /api/runtime, read once (useRuntime: no polling, no refetch). Green when
 * the Hub verified the engine; amber with a warning icon when it couldn't,
 * its title "Not verified: <mismatch>" ("not checked yet" without one).
 * Nothing is drawn until the runtime is known (still loading, a failed
 * read, a runtime it doesn't name).
 */
import { TriangleAlert } from 'lucide-react';
import { cn } from '@portcullis/ui';
import { useRuntime } from '../../lib/apps/queries';

const RUNTIME_NAME: Record<string, string> = { docker: 'Docker', podman: 'Podman', kubernetes: 'Kubernetes' };

export function RuntimeBadge() {
  const { data } = useRuntime();
  const name = data && Object.hasOwn(RUNTIME_NAME, data.runtime) ? RUNTIME_NAME[data.runtime] : undefined;
  if (!data || !name) return null;
  const verified = data.verified === true;
  return (
    <span
      id="runtime-badge"
      data-verified={verified ? 'true' : 'false'}
      title={verified ? undefined : `Not verified: ${data.mismatch || 'not checked yet'}`}
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-full px-2 text-xs font-semibold leading-5',
        verified ? 'bg-success/10 text-success-text' : 'bg-warn/10 text-warn-text'
      )}
    >
      {!verified && <TriangleAlert className="h-3 w-3 shrink-0" aria-hidden="true" />}
      {name}
      {!verified && <span className="sr-only"> (not verified)</span>}
    </span>
  );
}
