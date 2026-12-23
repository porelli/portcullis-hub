'use client';

/**
 * <AIActivity instanceId>: Recent AI activity table with Time, Person, Client, What, Decision.
 */
import * as React from 'react';
import { Badge, Mono } from '@portcullis/ui';
import { useQuery } from '@tanstack/react-query';
import { api } from '@portcullis/api';
import { activityRow, type ActivityRow } from '../../lib/ai/model';

function DecisionBadge({ decision }: { decision: string }) {
  const variant = decision === 'allowed' ? 'success' : decision === 'denied' ? 'danger' : 'warn';
  return <Badge variant={variant}>{decision}</Badge>;
}

function ActivityTable({ rows }: { rows: ActivityRow[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border">
            <th className="pb-2 text-left font-medium">Time</th>
            <th className="pb-2 text-left font-medium">Person</th>
            <th className="pb-2 text-left font-medium">Client</th>
            <th className="pb-2 text-left font-medium">What</th>
            <th className="pb-2 text-left font-medium">Decision</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-b border-border">
              <td className="py-2">
                <Mono className="text-xs">{new Date(row.time).toLocaleString()}</Mono>
              </td>
              <td className="py-2">{row.person}</td>
              <td className="py-2">{row.client}</td>
              <td className="py-2">
                <Mono className="text-xs">{row.what}</Mono>
              </td>
              <td className="py-2">
                <DecisionBadge decision={row.decision} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AIActivity({ instanceId }: { instanceId: string }) {
  const { data, error } = useQuery({
    queryKey: ['ai-activity', instanceId],
    queryFn: async () => {
      const response = await api.GET('/api/ai/activity', {
        params: { query: { instance: instanceId, n: 20 } },
      });
      if (response.error) throw new Error(response.error.error || 'Failed to load AI activity');
      return response.data!;
    },
  });

  const rows = data?.lines?.map(activityRow) || [];

  return (
    <section data-ai-activity="" className="space-y-3">
      <h3 className="text-base font-semibold">Recent AI activity</h3>

      {error && (
        <div role="alert" className="text-sm text-danger-text">
          {error.message}
        </div>
      )}

      {!error && rows.length > 0 && (
        <>
          <ActivityTable rows={rows} />
          {data?.incomplete && (
            <p data-ai-incomplete="" className="text-sm text-text-muted">
              The log is incomplete (older entries were rotated out).
            </p>
          )}
          <p className="text-sm text-text-muted">
            The newest 20 requests from the gate&apos;s access log (never the arguments or results). All of them: the
            Audit tab, &quot;via AI&quot;.{' '}
            <a data-ai-older="" href={`/audit/?via=ai&instance=${instanceId}`} className="underline hover:no-underline">
              Older
            </a>
          </p>
        </>
      )}

      {!error && rows.length === 0 && <p className="text-sm text-text-muted">No activity yet.</p>}
    </section>
  );
}
