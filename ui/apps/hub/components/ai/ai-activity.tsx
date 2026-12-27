'use client';

/**
 * <AIActivity id>: the instance's recent AI activity (GET
 * /api/ai/activity?instance=<id>&n=20; the old aiTabHtml's activity
 * section, instance-tabs.html's AI frame): Time, Person, Client, What,
 * Decision. No person or client still has its words ("(no valid token)",
 * "unknown"), and a decision is a word badge, never colour alone. A read
 * error shows inline here while the rest of the tab works (Review Focus 4).
 */
import * as React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { api, unwrap, type AIActivityResponse } from '@portcullis/api';
import {
  Mono,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useMediaQuery,
} from '@portcullis/ui';
import { activityRow, decisionWord, type ActivityRow } from '../../lib/ai/model';
import { shortDate } from '../../lib/instance/format';
import { ToneBadge } from './tone-badge';

export const ACTIVITY_N = 20;

export function useAIActivity(id: string) {
  return useQuery({
    queryKey: ['ai-activity', id],
    queryFn: async () =>
      unwrap<AIActivityResponse>(
        await api.GET('/api/ai/activity', { params: { query: { instance: id, n: ACTIVITY_N } } })
      ),
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
}

function Decision({ d, after }: { d: string; after?: string }) {
  const w = decisionWord(d, after);
  return <ToneBadge tone={w.tone}>{w.word}</ToneBadge>;
}

function What({ r }: { r: ActivityRow }) {
  return (
    <>
      <Mono className="break-all text-xs">{r.what}</Mono>
      {r.via && <div className="text-xs text-text-muted">{r.via}</div>}
    </>
  );
}

export function AIActivity({ id }: { id: string }) {
  const { data, error } = useAIActivity(id);
  const wide = useMediaQuery('(min-width: 768px)');
  const headingId = React.useId();
  const rows = (data?.lines || []).map(activityRow);

  let body: React.ReactNode;
  if (error) {
    body = (
      <p role="alert" className="text-sm text-danger-text">
        {error.message || "AI activity can't be read right now"}
      </p>
    );
  } else if (!data) {
    body = <Skeleton className="h-16" />;
  } else if (!rows.length) {
    body = <p className="text-sm text-text-muted">No AI requests yet.</p>;
  } else if (wide) {
    body = (
      <Table aria-labelledby={headingId}>
        <TableHeader>
          <TableRow>
            <TableHead>Time</TableHead>
            <TableHead>Person</TableHead>
            <TableHead>Client</TableHead>
            <TableHead>What</TableHead>
            <TableHead>Decision</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r, i) => (
            <TableRow key={i} data-ai-row="">
              <TableCell className="whitespace-nowrap text-xs">{shortDate(r.time)}</TableCell>
              <TableCell>{r.person}</TableCell>
              <TableCell>
                <Mono className="text-xs">{r.client}</Mono>
              </TableCell>
              <TableCell>
                <What r={r} />
              </TableCell>
              <TableCell>
                <Decision d={r.decision} after={r.after} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    );
  } else {
    body = (
      <ul className="divide-y divide-border" aria-labelledby={headingId}>
        {rows.map((r, i) => (
          <li key={i} data-ai-row="" className="space-y-1 py-2 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-text-muted">{shortDate(r.time)}</span>
              <span>{r.person}</span>
              <Mono className="text-xs">{r.client}</Mono>
            </div>
            <What r={r} />
            <div>
              <Decision d={r.decision} after={r.after} />
            </div>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <section data-ai-activity="" aria-labelledby={headingId} className="min-w-0 space-y-3 rounded-lg border border-border bg-surface p-4">
      <h2 id={headingId} className="text-base font-semibold">
        Recent AI activity
      </h2>
      {data?.incomplete && (
        <p data-ai-incomplete="" className="text-sm text-warn-text">
          Some AI requests may be missing: a gate replica&apos;s access log couldn&apos;t all be read right now.
        </p>
      )}
      {data?.older_not_loaded && (
        <p data-ai-older="" className="text-sm text-text-muted">
          Older activity isn&apos;t loaded.
        </p>
      )}
      {body}
      {/* Only under a non-empty table (the old UI). */}
      {!error && rows.length > 0 && (
        <p className="text-sm text-text-muted">
          The newest {ACTIVITY_N} requests from the gate&apos;s access log (never the arguments or results). All of them:
          the{' '}
          <Link data-ai-audit="" className="underline" href={'/audit/?via=ai&instance=' + encodeURIComponent(id)}>
            Audit
          </Link>{' '}
          tab, “via AI”.
        </p>
      )}
    </section>
  );
}

