'use client';

/**
 * Settings → Storage, the data hooks (contract §14). The folders list is
 * read on open and after each write (invalidateFolders), never on an
 * interval; an accepted op's record is read every 1000 ms only while it
 * runs (useFolderOp, paused while the tab is hidden). Nothing else polls.
 */
import * as React from 'react';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  ApiError,
  SessionLostError,
  api,
  requestJSON,
  unwrap,
  type FolderView,
  type FoldersList,
  type OpAccepted,
  type OpRecord,
  type ServerView,
  type ServersPage,
} from '@portcullis/api';
import { useDocumentVisible, usePoll } from '@portcullis/ui';
import { isSafePollUrl } from '../../../components/op/op-endpoints';
import { invalidateSettingsCounts } from '../attention';

export const FOLDERS_KEY = ['folders'] as const;
/** The old POLL_MS: an op record's pace while it runs. */
export const POLL_MS = 1000;

/** GET /api/folders: the folders list. */
export async function readFolders(): Promise<FolderView[]> {
  return (await unwrap<FoldersList>(await api.GET('/api/folders', {}))).folders || [];
}

/** GET /api/folders: the shared folders, read on mount (the one copy: the folder pick re-exports it). */
export function useFolders() {
  return useQuery({ queryKey: FOLDERS_KEY, queryFn: readFolders });
}

/** The folders read again now (an assignment starts from the folder's current uses, never a cached copy). */
export function fetchFoldersNow(qc: QueryClient): Promise<FolderView[]> {
  return qc.fetchQuery({ queryKey: FOLDERS_KEY, queryFn: readFolders, staleTime: 0 });
}

export interface FolderServers {
  /** Every server, the primary first. */
  servers: ServerView[];
  /** The workers a new folder may be on: not the primary, state "ready". */
  workers: ServerView[];
  /** Each server's bind roots (none = []). */
  bindRoots: Record<string, string[]>;
}

/** The old serverField's list and each server's roots, from 3b's ['servers'] read (once). */
export function foldersServers(p: ServersPage): FolderServers {
  const servers = p.servers || [];
  const bindRoots: Record<string, string[]> = {};
  for (const s of servers) bindRoots[s.id] = s.bind_roots || [];
  return { servers, workers: servers.filter((s) => s.id !== 'primary' && s.state === 'ready'), bindRoots };
}

/** GET /api/servers (the same key and read as the instance page's useServers), as FolderServers. */
export function useServersForFolders(enabled = true) {
  return useQuery({
    queryKey: ['servers'],
    queryFn: async () => unwrap<ServersPage>(await api.GET('/api/servers', {})),
    select: foldersServers,
    enabled,
  });
}

/** After every folder write: the folders, the instances (their folder settings), the doctor (its badge) and the Settings counts. */
export async function invalidateFolders(qc: QueryClient): Promise<void> {
  await Promise.all([
    qc.invalidateQueries({ queryKey: FOLDERS_KEY }),
    qc.invalidateQueries({ queryKey: ['instances'] }),
    qc.invalidateQueries({ queryKey: ['doctor'] }),
    invalidateSettingsCounts(qc),
  ]);
}

export interface FolderPreview<T> {
  /** The newest round's answer (none while it is asked). */
  data?: T;
  error?: unknown;
  /** Ask again: the answer goes at once, the next one replaces it. */
  again: () => void;
}

/**
 * A dialog's preview (Undo last fix's, Re-check identity's: a POST that
 * changes nothing), asked once on mount and again on again(). Each round
 * is its own query (an older answer is never shown for a newer round),
 * kept only while the dialog is open, never retried and never re-read on
 * its own (nothing polls). Not enabled (impersonating: the Hub refuses
 * every POST, R36): nothing is sent.
 */
export function useFolderPreview<T>(kind: string, folder: string, ask: () => Promise<T>, enabled = true): FolderPreview<T> {
  const mount = React.useId();
  const [round, setRound] = React.useState(0);
  const q = useQuery({
    queryKey: ['folder-preview', kind, folder, mount, round],
    queryFn: ask,
    enabled,
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const again = React.useCallback(() => setRound((r) => r + 1), []);
  return { data: q.data, error: q.error ?? undefined, again };
}

export interface FolderOp {
  /** The op's record while it runs, once read. */
  running?: OpRecord;
  /** Its first record with running false. */
  record?: OpRecord;
  done: boolean;
  /** Seconds since the op was accepted; it stops when the op ends. */
  elapsed: number;
  /** A read error (the last one; the poll keeps trying), or an unsafe poll URL. */
  error?: unknown;
  /**
   * The op can't be followed any more (nothing polls): the session was
   * lost, OP_FAILED_READS reads in a row failed, or OP_GONE_READS in a row
   * found no record of this op (a Hub restart lost it).
   */
  lost?: boolean;
}

/** Failed reads in a row (backing off: about 30 s) before the op is given up. */
export const OP_FAILED_READS = 5;
/** Reads in a row with no record of this op (one a second) before it is given up. */
export const OP_GONE_READS = 30;

/**
 * The old runOp: follows an accepted op (202 {op_id, poll}) at acc.poll
 * every POLL_MS while it runs and the tab is visible. A 404 (the record is
 * not written yet) and a record of another op_id are ignored; the first
 * record of this op_id with running false ends it (and the folder lists
 * are read again). No acc: nothing polls. A session loss, OP_FAILED_READS
 * failed reads in a row or OP_GONE_READS reads in a row without this op's
 * record end the polling: lost (M1; the old runOp threw and freed the
 * dialog).
 */
export function useFolderOp(folder: string, acc?: Pick<OpAccepted, 'op_id' | 'poll'> | null): FolderOp {
  const qc = useQueryClient();
  const opId = acc?.op_id;
  const poll = acc?.poll;
  const safe = !!poll && isSafePollUrl(poll);
  // The reads in a row that failed or found nothing, for this op_id; the op_id given up.
  const misses = React.useRef<{ opId?: string; failed: number; gone: number }>({ failed: 0, gone: 0 });
  const [lostId, setLostId] = React.useState<string | null>(null);
  const lost = !!opId && lostId === opId;
  const q = usePoll<OpRecord | null>(
    ['folder-op', folder, opId, poll],
    async () => {
      const m = misses.current;
      if (m.opId !== opId) misses.current = { opId, failed: 0, gone: 0 };
      const cur = misses.current;
      const gone = () => {
        cur.failed = 0;
        if (++cur.gone >= OP_GONE_READS && opId) setLostId(opId);
        return null;
      };
      let rec: OpRecord;
      try {
        rec = await requestJSON<OpRecord>(poll!);
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) return gone();
        if (e instanceof SessionLostError || ++cur.failed >= OP_FAILED_READS) {
          if (opId) setLostId(opId);
        }
        throw e;
      }
      if (!rec || rec.op_id !== opId) return gone();
      cur.failed = 0;
      cur.gone = 0;
      return rec;
    },
    (rec) => (rec && !rec.running ? false : POLL_MS),
    { enabled: !!opId && safe && !lost, staleTime: (rec) => (rec && !rec.running ? Infinity : 0) }
  );
  const rec = opId && safe ? q.data : undefined;
  const ended = rec && !rec.running ? rec : undefined;

  // The elapsed count: from the op's start (its op_id first seen) to its
  // end, counted while the tab is visible (a hidden tab catches up when it
  // comes back) and once more when the op ends.
  const visible = useDocumentVisible();
  const start = React.useRef<{ opId: string; t0: number } | null>(null);
  const [count, setCount] = React.useState<{ opId?: string; s: number }>({ s: 0 });
  React.useEffect(() => {
    if (!opId) return;
    if (start.current?.opId !== opId) start.current = { opId, t0: Date.now() };
    const t0 = start.current.t0;
    const tick = () => setCount({ opId, s: Math.max(0, Math.round((Date.now() - t0) / 1000)) });
    if (ended) {
      const t = setTimeout(tick, 0);
      return () => clearTimeout(t);
    }
    if (!visible) return;
    const t = setInterval(tick, POLL_MS);
    return () => clearInterval(t);
  }, [opId, ended, visible]);

  React.useEffect(() => {
    if (ended) void invalidateFolders(qc);
  }, [ended, qc]);

  const out: FolderOp = { done: !!ended, elapsed: opId && count.opId === opId ? count.s : 0 };
  if (rec && rec.running) out.running = rec;
  if (ended) out.record = ended;
  else if (lost) out.lost = true;
  if (opId && poll && !safe) out.error = new Error('Invalid poll URL: failed security validation');
  else if (q.error) out.error = q.error;
  return out;
}
