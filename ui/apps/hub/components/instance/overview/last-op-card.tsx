'use client';

/**
 * <LastOpCard id>: the instance's last operation (<op> <ok|failed> <date>, with
 * "show steps") and the newest backup line from GET /api/instances/{id}/backups.
 */
import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, unwrap, type OpRecord } from '@portcullis/api';
import { Badge, Mono } from '@portcullis/ui';
import { useLastOp } from '../../../lib/instance/queries';
import { useOpProgress } from '../../op/op-progress-context';
import { Card } from './card';

function formatDate(iso: string): string {
  const d = new Date(iso);
  const day = d.getDate();
  const month = d.toLocaleDateString('en-US', { month: 'short' });
  const year = d.getFullYear();
  const time = d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
  return `${day} ${month} ${year}, ${time}`;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  return (bytes / (1024 * 1024 * 1024)).toFixed(1) + ' GB';
}

export function LastOpCard({ id }: { id: string }) {
  const { data: lastOp } = useLastOp(id);
  const opProgress = useOpProgress();

  // GET /api/instances/{id}/backups: still a todo schema, read loosely.
  const { data: backups } = useQuery({
    queryKey: ['backups', id],
    queryFn: async () => {
      const res = await api.GET('/api/instances/{id}/backups', {
        params: { path: { id } },
      });
      // Response is todo schema, so unwrap as any and handle loosely.
      return (await unwrap<any[]>(res)) || [];
    },
  });

  const newest = backups?.[0];

  return (
    <Card id="inst-lastop" data-overview-card="lastop">
      <h2 className="mb-3 text-lg font-semibold">Last operation</h2>
      {lastOp ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium">{lastOp.op}</span>
          <Badge variant={lastOp.ok ? 'success' : 'danger'}>{lastOp.ok ? 'ok' : 'failed'}</Badge>
          <Mono className="text-xs text-text-muted">{formatDate(lastOp.at)}</Mono>
          <span className="flex-1" />
          <button
            type="button"
            onClick={() => opProgress.open(id, lastOp.op_id)}
            className="text-sm text-accent hover:underline"
            data-op-show
          >
            show steps
          </button>
        </div>
      ) : (
        <p className="text-sm text-text-muted">No operations yet.</p>
      )}
      {newest && (
        <p className="mt-3 text-sm text-text-muted">
          Newest backup: <Mono className="text-xs">{newest.archive}</Mono> · {newest.reason} ·{' '}
          {formatDate(newest.at)} · {formatSize(newest.size_bytes)}
        </p>
      )}
    </Card>
  );
}
