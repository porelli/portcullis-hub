'use client';

/**
 * useOpEnd(instance, opId, onEnd): onEnd(record) once, when the operation
 * opId of instance has ended. The record is read through the key the
 * progress sheet polls (['op-record', instance, opId]), every 2 s while it
 * runs, so the end is seen whether the sheet is open or not.
 */
import * as React from 'react';
import type { OpRecord } from '@portcullis/api';
import { useOpRecord } from '../../lib/updates/queries';

export function useOpEnd(instance: string, opId: string | undefined, onEnd: (r: OpRecord) => void) {
  const { data } = useOpRecord(instance, opId, 'detail');
  const done = React.useRef<string | null>(null);
  const cb = React.useRef(onEnd);
  React.useEffect(() => {
    cb.current = onEnd;
  });
  React.useEffect(() => {
    if (!opId || !data || data.op_id !== opId || data.running || done.current === opId) return;
    done.current = opId;
    cb.current(data);
  }, [data, opId]);
}
