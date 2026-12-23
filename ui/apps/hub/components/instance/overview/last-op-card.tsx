'use client';

/**
 * <LastOpCard id> (#inst-lastop): the instance's last lifecycle operation
 * (the page's shared useLastOp read: GET /api/templates/lastop/{id}) as
 * "<op> <ok|running|stopped|failed> <date>" with show steps (it opens the
 * progress sheet), its error and hint; then the newest backup (the first
 * item of GET /api/instances/{id}/backups). The old loadInstLastOp.
 */
import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, unwrap, type OpRecord } from '@portcullis/api';
import { Mono } from '@portcullis/ui';
import type { InstStatus } from '../../../lib/apps/model';
import { fullDate, shortDate, sizeText } from '../../../lib/instance/format';
import { useLastOp } from '../../../lib/instance/queries';
import { opPhase } from '../../op/op-words';
import { useOpProgress } from '../../op/op-progress-context';
import { StatusBadge } from '../../apps/status-badge';
import { OverviewCard } from './card';

/** hub.BackupEntry's fields the line shows (the response's schema is written in Plan 3e). */
interface BackupLine {
  archive: string;
  reason: string;
  created_at: string;
  size: number;
}

/** GET /api/instances/{id}/backups, newest first. */
export function useInstanceBackups(id: string) {
  return useQuery({
    queryKey: ['backups', id],
    queryFn: async () =>
      ((await unwrap<unknown>(await api.GET('/api/instances/{id}/backups', { params: { path: { id } } }))) ??
        []) as BackupLine[],
  });
}

/** A record's word: a running or stopped operation is no failure (contract §11.7). */
function outcome(r: OpRecord): InstStatus {
  const ph = opPhase(r);
  if (ph === 'ok') return { text: 'ok', tone: 'success', dot: 'none' };
  if (ph === 'running' || ph === 'stopping') return { text: 'running', tone: 'info', dot: 'none' };
  if (ph === 'stopped') return { text: 'stopped', tone: 'muted', dot: 'none' };
  return { text: 'failed', tone: 'danger', dot: 'none' };
}

function OpLine({ id, r }: { id: string; r: OpRecord }) {
  const progress = useOpProgress();
  return (
    <>
      <div data-lastop-line="" className="flex flex-wrap items-center gap-2 text-sm">
        <b>{r.op}</b>
        <StatusBadge status={outcome(r)} />
        <Mono className="text-xs text-text-muted">{fullDate(r.at)}</Mono>
        {(r.steps || []).length > 0 && (
          <button
            type="button"
            data-op-show={id}
            onClick={() => progress.open(id, r.op_id)}
            className="ml-auto inline-flex items-center text-accent underline underline-offset-2"
            style={{ minHeight: 'var(--pc-touch)' }}
          >
            {r.running ? 'show progress' : 'show steps'}
          </button>
        )}
      </div>
      {r.rolled_back && (
        <p className="mt-1 text-sm text-text-muted">rolled back (compose down: containers and network removed, volumes kept)</p>
      )}
      {r.error && <p className="mt-1 text-sm text-danger-text">{r.error}</p>}
      {r.hint && <p className="mt-1 text-sm">{r.hint}</p>}
    </>
  );
}

function Newest({ id }: { id: string }) {
  const { data, error } = useInstanceBackups(id);
  if (error)
    return (
      <div role="alert" className="mt-3 text-sm text-danger-text">
        {error.message || 'The backups could not be read.'}
      </div>
    );
  if (!data) return null;
  const b = data[0];
  if (!b) return <p className="mt-3 text-sm text-text-muted">No backups yet.</p>;
  return (
    <p className="mt-3 text-sm">
      Newest backup: <Mono className="break-all text-xs">{b.archive}</Mono>
      {' · ' + b.reason + ' · ' + shortDate(b.created_at) + ' · ' + sizeText(b.size)}
    </p>
  );
}

export function LastOpCard({ id }: { id: string }) {
  const { data: last, isPending } = useLastOp(id);
  return (
    <OverviewCard title="Last operation" id="inst-lastop" data-overview-card="lastop">
      {last ? (
        <OpLine id={id} r={last} />
      ) : isPending ? (
        <p className="text-sm text-text-muted">Loading…</p>
      ) : (
        <p className="text-sm text-text-muted">No lifecycle operation recorded.</p>
      )}
      <Newest id={id} />
    </OverviewCard>
  );
}
