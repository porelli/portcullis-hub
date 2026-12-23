'use client';

/**
 * <SetupRun run onDone>: what follows a create the Hub took (202), the
 * old setupFlow's decisions (TestHubSetupStartFlow). It watches the
 * create's op record (the same query as the progress sheet's, so one
 * poll), and once it ended ok:
 *   - the Kubernetes priority first (PUT …/availability; refused: nothing starts);
 *   - Save without starting, or a form replaced while the create ran:
 *     the instance page with "Created. Not started.";
 *   - Start: the instance page, then 3a's Enable with its LAN-only check
 *     (declined: "Created. Not started."), and the page's notice once the
 *     enable ended.
 * A create that failed stays in the sheet: nothing else happens.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError, api, unwrap, type AvailabilityBody, type OpRecord } from '@portcullis/api';
import { confirm } from '@portcullis/ui';
import { OP_WATCH_GIVE_UP_ERRORS, useOpRecord } from '../../lib/updates/queries';
import { instanceHref } from '../../lib/updates/format';
import { PRIORITIES } from '../../lib/setup/model';
import { priorityBody, type Priority } from '../../lib/availability/model';
import { useInstanceActions } from '../apps/instance-actions';
import { usePageFlash } from '../instance/page-flash';
import { useGuardedNavigate } from '../instance/leave-guard';

export interface SetupRunInfo {
  instance: string;
  opId: string;
  /** Start (else Save without starting). */
  start: boolean;
  /** The form was replaced while the create ran: nothing starts. */
  replaced: boolean;
  /** "Nextcloud · Family". */
  name: string;
  /** Kubernetes: the priority chosen ('' / normal: none to set). */
  priority: string;
}

export const NOT_STARTED = 'Created. Not started.';
export const DID_NOT_START = "Created, but it didn't start: the instance stays created and stopped.";
export const STARTING = 'Created. Starting it…';
/** The enable's record can no longer be read: where it stands is on the page. */
export const STARTING_UNKNOWN = "Created. Its start can't be followed any more: check the instance's status.";
type Put = { view: unknown } | { refused: { error: string } };

async function putAvailability(id: string, body: AvailabilityBody): Promise<Put> {
  const res = await api.PUT('/api/instances/{id}/availability', { params: { path: { id } }, body });
  const err = res.error as { error?: unknown; n_minus_1?: unknown } | undefined;
  if (res.response.status === 409 && err && Array.isArray(err.n_minus_1)) return { refused: { error: String(err.error || '') } };
  return { view: await unwrap<unknown>(res) };
}

/**
 * availability.js setPriority: the setup form's priority after the create
 * (Runs on stays Any node). A raise the N−1 check refuses asks with its
 * sentence (Plan 2's confirm, Cancel focused); '' when set, else why not.
 */
export async function setPriority(id: string, priority: string): Promise<string> {
  if (!priority || priority === 'normal') return '';
  const body = priorityBody(priority as Priority);
  const label = (PRIORITIES.find((p) => p[0] === priority) || [priority, priority])[1];
  try {
    let r = await putAvailability(id, body);
    if ('refused' in r) {
      const why = r.refused.error;
      const ok = await confirm({
        title: 'Raise ' + id + ' to ' + label + ' anyway?',
        body: why + '.',
        confirmLabel: 'Raise anyway',
        danger: true,
      });
      if (!ok) return 'kept at Normal: ' + why;
      r = await putAvailability(id, priorityBody(priority as Priority, true));
      if ('refused' in r) return 'kept at Normal: ' + r.refused.error;
    }
    return '';
  } catch (err) {
    return 'kept at Normal: ' + (err instanceof Error ? err.message : String(err));
  }
}

const ended = (r: OpRecord | undefined): r is OpRecord => !!r && !r.running;

export function SetupRun({ run, onDone }: { run: SetupRunInfo; onDone: () => void }) {
  const qc = useQueryClient();
  const flash = usePageFlash();
  const navigate = useGuardedNavigate();
  const actions = useInstanceActions(run.instance);
  const create = useOpRecord(run.instance, run.opId, 'sheet');
  const [enableOp, setEnableOp] = React.useState('');
  const enable = useOpRecord(run.instance, enableOp || undefined, 'sheet');
  const warnings = React.useRef<string[]>([]);
  const stage = React.useRef<'create' | 'after' | 'enable' | 'done'>('create');
  const done = React.useRef(onDone);
  const enableNow = React.useRef(actions.enable);
  React.useEffect(() => {
    done.current = onDone;
    enableNow.current = actions.enable;
  });

  const say = React.useCallback(
    (text: string, more: string[] = []) => flash.set(run.instance, { text, warnings: warnings.current.concat(more) }),
    [flash, run.instance]
  );

  React.useEffect(() => {
    const rec = create.data;
    // Another op's record is never the create's end (the effect below ends the watcher).
    if (stage.current !== 'create' || !ended(rec) || (rec.op_id && rec.op_id !== run.opId)) return;
    stage.current = 'after';
    void qc.invalidateQueries({ queryKey: ['instances'] });
    if (!rec.ok) {
      // The sheet shows the failure; nothing was created to start.
      stage.current = 'done';
      done.current();
      return;
    }
    warnings.current = rec.warnings || [];
    const page = instanceHref(run.instance);
    void (async () => {
      const startIt = run.start && !run.replaced;
      // The priority is set before anything starts; a refused one starts nothing.
      const why = await setPriority(run.instance, run.priority);
      if (why) {
        say('Created, not started: priority ' + why);
        await navigate(page);
      } else if (!startIt) {
        say(NOT_STARTED);
        await navigate(page);
      } else {
        say(STARTING);
        await navigate(page);
        const r = await enableNow.current();
        if ('opId' in r && r.opId) {
          stage.current = 'enable';
          setEnableOp(r.opId);
          return;
        }
        if ('declined' in r) say(NOT_STARTED);
        else say(DID_NOT_START, ['error' in r ? r.error : 'the Hub answered no operation']);
      }
      stage.current = 'done';
      done.current();
    })();
  }, [create.data, qc, run, say, navigate]);

  // The enable's record can't be followed (rotated away, another op's
  // record answered for it, reads failing for good): the sheet says why;
  // the watcher ends with the page's notice instead of polling for ever.
  React.useEffect(() => {
    if (stage.current !== 'enable') return;
    const rec = enable.data;
    const lost =
      (enable.error instanceof ApiError && enable.error.status === 404) ||
      enable.errorUpdateCount >= OP_WATCH_GIVE_UP_ERRORS ||
      (!!rec && !!rec.op_id && rec.op_id !== enableOp);
    if (!lost) return;
    stage.current = 'done';
    void qc.invalidateQueries({ queryKey: ['instances'] });
    say(STARTING_UNKNOWN);
    done.current();
  }, [enable.data, enable.error, enable.errorUpdateCount, enableOp, qc, say]);

  React.useEffect(() => {
    const rec = enable.data;
    if (stage.current !== 'enable' || !ended(rec) || rec.op_id !== enableOp) return;
    stage.current = 'done';
    void qc.invalidateQueries({ queryKey: ['instances'] });
    if (rec.ok) say(run.name + ' is set up and running.', rec.warnings || []);
    else say(DID_NOT_START, [rec.error || 'the enable failed']);
    done.current();
  }, [enable.data, enableOp, qc, run.name, say]);

  // The create's record can't be followed (rotated away, another op's
  // record answered for it, reads failing for good): the sheet says so;
  // nothing starts.
  React.useEffect(() => {
    if (stage.current !== 'create') return;
    const rec = create.data;
    if (
      (create.error instanceof ApiError && create.error.status === 404) ||
      create.errorUpdateCount >= OP_WATCH_GIVE_UP_ERRORS ||
      (!!rec && !!rec.op_id && rec.op_id !== run.opId)
    ) {
      stage.current = 'done';
      done.current();
    }
  }, [create.data, create.error, create.errorUpdateCount, run.opId]);

  return null;
}
