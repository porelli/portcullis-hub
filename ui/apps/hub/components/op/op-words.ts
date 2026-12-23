/**
 * The words of an operation (contract §11.7): what the progress sheet calls
 * it while it runs and once it ended. Plan 2 covers the Updates operations;
 * Plan 3 adds the others to OP_WORDS.
 */
import type { OpRecord } from '@portcullis/api';

/** Where an operation stands, from its record (the old panel's oppPhase). */
export type OpPhase = 'running' | 'stopping' | 'ok' | 'stopped' | 'undo_failed' | 'interrupted' | 'failed';

export function opPhase(r: OpRecord): OpPhase {
  if (r.running) return r.stopping ? 'stopping' : 'running';
  if (r.ok) return 'ok';
  if (r.stopped_at && !r.error) return 'stopped';
  if (r.stopped_at) return 'undo_failed';
  if (r.interrupted) return 'interrupted';
  return 'failed';
}

export interface OpWords {
  /** "Updating": the title while it runs, before the app's name. */
  ing: string;
  /** The title for app in phase: "Updating gitea failed". */
  title(app: string, phase: OpPhase): string;
  /** "updated": "gitea is updated", "gitea was not updated". */
  ed: string;
  /** What a Stop leaves behind: "the previous version is back". */
  stopped: string;
  /** Who started it when the record names no actor. */
  nobody: string;
}

type Base = Omit<OpWords, 'title'>;

const OP_WORDS: Record<string, Base> = {
  // The Apps list's operations (Plan 3a): the old OP_WORDS' words; what a
  // Stop leaves and who started it are the fallback's.
  enable: { ing: 'Enabling', ed: 'enabled', stopped: 'everything is back as before', nobody: 'the Hub' },
  disable: { ing: 'Disabling', ed: 'disabled', stopped: 'everything is back as before', nobody: 'the Hub' },
  restart: { ing: 'Restarting', ed: 'restarted', stopped: 'everything is back as before', nobody: 'the Hub' },
  update: {
    ing: 'Updating',
    ed: 'updated',
    stopped: 'the previous version is back',
    nobody: 'the maintenance window',
  },
  db_upgrade: {
    ing: 'Upgrading the database of',
    ed: 'upgraded',
    stopped: 'the previous database is back',
    nobody: 'the maintenance window',
  },
};

function withTitle(w: Base): OpWords {
  return {
    ...w,
    title(app, phase) {
      switch (phase) {
        case 'running':
          return `${w.ing} ${app}`;
        case 'stopping':
          return `Stopping ${app} — undoing`;
        case 'ok':
          return `${app} is ${w.ed}`;
        case 'stopped':
          return `${app} was not ${w.ed}`;
        case 'undo_failed':
          return `Stopping ${app} — the undo failed`;
        case 'interrupted':
          return `${w.ing} ${app} was interrupted`;
        case 'failed':
          return `${w.ing} ${app} failed`;
      }
    },
  };
}

export function opWords(op: string): OpWords {
  return withTitle(
    OP_WORDS[op] ?? {
      ing: `Running ${op || 'an operation'} on`,
      ed: 'done',
      stopped: 'everything is back as before',
      nobody: 'the Hub',
    }
  );
}

/**
 * Why a Stop of opId was refused (409), from the record the Hub answered
 * with (the old panel's oppStopRefusal).
 */
export function stopRefusal(r: OpRecord, opId: string): string {
  if (r.op_id !== opId) {
    return r.running
      ? 'the operation changed — another one runs now, nothing was stopped'
      : 'the operation changed — the one shown already ended, nothing was stopped';
  }
  if (!r.running) return r.ok ? 'it finished before Stop took effect' : 'nothing to stop, the operation already ended';
  if (r.point_of_no_return) return 'past the point of no return — finishing';
  if (r.stopping) return 'it is already stopping';
  return "it is finishing and can't be stopped any more";
}
