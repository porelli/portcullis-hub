'use client';

/**
 * <UserSweepAlert>: the guarded Keycloak stale-record cleanup (contract
 * §13). Paused when LLDAP looks wrong: nothing is removed from Keycloak
 * until an admin checks LLDAP and types resume (audited). Skipped while
 * LLDAP is unreachable: it retries every minute, and the note shows only
 * once the skip has lasted 5 minutes (the old renderUserSweep).
 */
import * as React from 'react';
import type { UserSweepStatus } from '@portcullis/api';
import { Button, Input, toast } from '@portcullis/ui';
import { useResumeUserSweep, useUserSweep } from '../../lib/apps/queries';

const SKIP_GRACE_MS = 5 * 60 * 1000;

function shown(st: UserSweepStatus | undefined, now: number): 'paused' | 'skipped' | null {
  if (!st || !st.configured) return null;
  if (st.paused) return 'paused';
  if (st.skipped && now - Date.parse(st.skipped_since || '') >= SKIP_GRACE_MS) return 'skipped';
  return null;
}

const BOX = 'space-y-2 rounded border border-danger/40 bg-danger/10 p-3 text-sm';

export function UserSweepAlert() {
  // The skip's age as of the answer (the old page judged it when it read it).
  const { data: st, dataUpdatedAt } = useUserSweep();
  const resume = useResumeUserSweep();
  const [word, setWord] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);

  const kind = shown(st, dataUpdatedAt);
  if (!kind || !st) return null;

  if (kind === 'skipped') {
    return (
      <div id="user-sweep" className={BOX}>
        <p className="font-medium">Removing people deleted in LLDAP is waiting</p>
        <p>{st.skipped}. It retries every minute.</p>
      </div>
    );
  }

  // The old page trimmed the typed word (case still counts).
  const typed = word.trim() === 'resume';
  const onResume = async () => {
    if (!typed) return;
    setError(null);
    try {
      await resume.mutateAsync('resume');
      setWord('');
      toast.success('Stale-record cleanup resumed');
    } catch (err) {
      setError((err as Error).message || 'Failed');
    }
  };

  return (
    <div id="user-sweep" className={BOX}>
      <p className="font-medium">LLDAP looks wrong — stale-record cleanup paused</p>
      <p>
        {st.reason} · Keycloak keeps every user meanwhile. Check LLDAP (restore it from a backup if it lost users)
        before resuming.
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex max-w-xs flex-1 flex-col gap-1">
          <label htmlFor="user-sweep-confirm">
            Type <code className="rounded bg-surface-2 px-1 font-mono">resume</code> to confirm
          </label>
          <Input
            id="user-sweep-confirm"
            placeholder="resume"
            autoComplete="off"
            value={word}
            onChange={(e) => setWord(e.target.value)}
          />
        </div>
        <Button
          write
          variant="danger"
          size="sm"
          data-user-sweep-resume=""
          disabled={!typed || resume.isPending}
          onClick={() => void onResume()}
        >
          Resume cleanup
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-danger-text">
          {error}
        </p>
      )}
    </div>
  );
}
