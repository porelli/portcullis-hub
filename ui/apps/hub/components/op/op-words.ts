/**
 * The words of an operation (contract §11.7): what the progress sheet calls
 * it while it runs and once it ended, for every op of the Apps area.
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
  /** The old `short`: a row's "Updating… show progress", the sheet's "then:". */
  short: string;
  /** What a Stop leaves behind: "the previous version is back". */
  stopped: string;
  /** Who started it when the record names no actor. */
  nobody: string;
}

type Base = Omit<OpWords, 'title' | 'stopped' | 'nobody'> & { stopped?: string; nobody?: string };

/**
 * Every op of the old table (web/index.html:1455–1469), verbatim, plus the
 * Hub's other instance op kinds (the Op* constants of internal/hub). What
 * a Stop leaves and who started it default to the fallback's.
 */
const OP_WORDS: Record<string, Base> = {
  enable: { ing: 'Enabling', ed: 'enabled', short: 'Enabling' },
  disable: { ing: 'Disabling', ed: 'disabled', short: 'Disabling' },
  restart: { ing: 'Restarting', ed: 'restarted', short: 'Restarting' },
  ai: { ing: 'Switching AI support for', ed: 'switched', short: 'Switching AI' },
  backup: {
    ing: 'Backing up',
    ed: 'backed up',
    short: 'Backing up',
    stopped: 'the partial archive was deleted; the app is back as before',
  },
  restore: { ing: 'Restoring', ed: 'restored', short: 'Restoring', stopped: 'rolled back: everything is back as before' },
  create: { ing: 'Creating', ed: 'created', short: 'Creating', stopped: 'the new instance was removed' },
  delete: {
    ing: 'Deleting',
    ed: 'deleted',
    short: 'Deleting',
    stopped: 'the delete was cancelled; the app is back as before',
  },
  usage_measure: {
    ing: 'Measuring storage',
    ed: 'measured',
    short: 'Measuring',
    stopped: 'stopped: the figures measured so far are kept',
  },
  update: {
    ing: 'Updating',
    ed: 'updated',
    short: 'Updating',
    stopped: 'the previous version is back',
    nobody: 'the maintenance window',
  },
  db_upgrade: {
    ing: 'Upgrading the database of',
    ed: 'upgraded',
    short: 'Upgrading the database',
    stopped: 'the previous database is back',
    nobody: 'the maintenance window',
  },
  update_batch: {
    ing: 'Updating apps',
    ed: 'updated',
    short: 'Updating apps',
    stopped: 'the batch stopped after the app it was updating',
    nobody: 'the maintenance window',
  },
  db_upgrade_batch: {
    ing: 'Upgrading databases',
    ed: 'upgraded',
    short: 'Upgrading databases',
    stopped: 'the batch stopped after the app it was upgrading',
    nobody: 'the maintenance window',
  },
  hosts: { ing: 'Changing the hostnames of', ed: 'moved to its new hostnames', short: 'Changing the hostnames' },
  move: { ing: 'Moving', ed: 'moved', short: 'Moving' },
  move_undo: { ing: 'Undoing the move of', ed: 'moved back', short: 'Undoing the move' },
  apply: { ing: 'Applying the settings of', ed: 'applied', short: 'Applying the settings' },
  start: { ing: 'Starting', ed: 'started', short: 'Starting' },
  stop: { ing: 'Stopping', ed: 'stopped', short: 'Stopping' },
  reload: { ing: 'Reloading', ed: 'reloaded', short: 'Reloading' },
  hook: { ing: 'Running a settings hook of', ed: 'done', short: 'Running a settings hook' },
  credentials: { ing: 'Revoking AI credentials of', ed: 'revoked', short: 'Revoking AI credentials' },
  mail_restart: { ing: 'Restarting the mail server', ed: 'restarted', short: 'Restarting the mail server' },
  mail_switch: { ing: 'Switching the mail server to', ed: 'switched', short: 'Switching the mail server' },
  mail_unwire: { ing: 'Unwiring', ed: 'unwired', short: 'Unwiring' },
};

/**
 * The sheet's inline Stop question and its yes, for an op whose Stop
 * undoes nothing (the rest ask "Stop <ing> <app> and undo what it did?",
 * "Yes, stop").
 */
export const STOP_QUESTIONS: Record<string, { q: string; yes: string }> = {
  usage_measure: {
    q: 'Stop measuring? The targets done so far keep their new figures; the rest keep the old ones.',
    yes: 'Stop',
  },
};

/** op's own Stop question (STOP_QUESTIONS' own keys only: never a prototype name), else undefined. */
export function stopQuestion(op: string): { q: string; yes: string } | undefined {
  return Object.hasOwn(STOP_QUESTIONS, op) ? STOP_QUESTIONS[op] : undefined;
}

/** A setup: a create whose record runs the enable too (steps keyed `enable:…`). */
const SETUP: Base = { ing: 'Setting up', ed: 'set up', short: 'Setting up', stopped: 'the new instance was removed' };

function withTitle(op: string, b: Base): OpWords {
  const w = { stopped: 'everything is back as before', nobody: 'the Hub', ...b };
  return {
    ...w,
    title(app, phase) {
      if (op === 'usage_measure') {
        // The storage measurement is no app's (contract §11.11).
        if (phase === 'ok') return 'Storage is measured';
        if (phase === 'stopped') return 'Storage measurement stopped: the figures measured so far are kept';
        if (phase === 'running' || phase === 'stopping') return w.ing;
        return w.ing + (phase === 'interrupted' ? ' was interrupted' : ' failed');
      }
      switch (phase) {
        case 'running':
          return `${w.ing} ${app}`;
        case 'stopping':
          return `Stopping ${app} — undoing`;
        case 'ok':
          return op === 'ai' ? `AI support for ${app} is switched` : `${app} is ${w.ed}`;
        case 'stopped':
          return op === 'ai' ? `AI support for ${app} was not switched` : `${app} was not ${w.ed}`;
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

/** op's words; with its record, a setup create reads "Setting up". */
export function opWords(op: string, record?: Pick<OpRecord, 'steps'>): OpWords {
  if (op === 'create' && record?.steps?.some((s) => s.key.startsWith('enable:'))) return withTitle(op, SETUP);
  return withTitle(
    op,
    OP_WORDS[op] ?? { ing: `Running ${op || 'an operation'} on`, ed: 'done', short: 'Working' }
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
  if (r.point_of_no_return) return 'the operation is past the point of no return.';
  if (r.stopping) return 'it is already stopping';
  return "it is finishing and can't be stopped any more";
}
