'use client';

/**
 * A People row's two dialogs (the mockup's keepout_dlg and end_dlg; the old
 * openKeepOut / keepOutSave and openEnd / endSave). The times are typed in
 * the Hub's zone (until.ts) and the labels name it. Cancel has the initial
 * focus; a problem or a refusal shows in the dialog, never as a toast.
 */
import * as React from 'react';
import { Ban, Hourglass } from 'lucide-react';
import { api, unwrap } from '@portcullis/api';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  formatHubDateTime,
  Input,
  Label,
  PD_DIALOG_CLOSE,
  PD_DIALOG_TITLE_ID,
  useSession,
} from '@portcullis/ui';
import { hubLocalToISO, isoToHubLocal } from '../../lib/groups/until';
import { useGroupAct, type WriteAnswer } from './use-group-act';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function focusCancel(id: string) {
  return (e: Event) => {
    e.preventDefault();
    document.getElementById(id)?.focus();
  };
}

export function KeepOutDialog({
  group,
  user,
  open,
  onOpenChange,
}: {
  group: string;
  user: string;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const zone = useSession().time_zone || 'UTC';
  const { run } = useGroupAct(group);
  const [reason, setReason] = React.useState('');
  const [until, setUntil] = React.useState('');
  const [reasonErr, setReasonErr] = React.useState('');
  const [untilErr, setUntilErr] = React.useState('');
  const [refusal, setRefusal] = React.useState('');
  const [busy, setBusy] = React.useState(false);

  const save = async () => {
    setReasonErr('');
    setUntilErr('');
    setRefusal('');
    const r = reason.trim();
    if (!r) {
      setReasonErr('Keeping someone out needs a reason.');
      document.getElementById('pk-reason')?.focus();
      return;
    }
    let iso: string | null;
    try {
      iso = hubLocalToISO(until, zone);
    } catch (e) {
      setUntilErr(errText(e));
      return;
    }
    setBusy(true);
    try {
      await run(
        async () =>
          unwrap<WriteAnswer>(
            await api.POST('/api/directory/groups/{group}/exceptions', {
              params: { path: { group } },
              body: { user, include: false, reason: r, until: iso } as never,
            })
          ),
        `${user} is kept out of ${group}`
      );
    } catch (e) {
      setRefusal(errText(e));
      setBusy(false);
      return;
    }
    setBusy(false);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeProps={PD_DIALOG_CLOSE} onOpenAutoFocus={focusCancel('pk-cancel')}>
        <DialogTitle id={PD_DIALOG_TITLE_ID} className="flex items-center gap-2">
          <Ban className="size-4" aria-hidden="true" />
          Keep {user} out of {group}
        </DialogTitle>
        <DialogDescription>
          {user} matches the rule of {group}. Kept out, they leave the group and stay out while the entry lasts; after
          its end they’re back in if they still match.
        </DialogDescription>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy) void save();
          }}
        >
          <div className="space-y-1">
            <Label htmlFor="pk-reason">
              Reason <span className="text-text-muted">(required)</span>
            </Label>
            <Input
              id="pk-reason"
              maxLength={500}
              placeholder="why?"
              autoComplete="off"
              value={reason}
              aria-invalid={reasonErr ? true : undefined}
              aria-describedby={reasonErr ? 'pk-reason-err' : undefined}
              onChange={(e) => setReason(e.target.value)}
            />
            {reasonErr ? (
              <p id="pk-reason-err" role="alert" className="text-sm text-danger-text">
                {reasonErr}
              </p>
            ) : null}
          </div>
          <div className="space-y-1">
            <Label htmlFor="pk-until">
              Until <span className="text-text-muted">(optional, your time: {zone})</span>
            </Label>
            <Input
              id="pk-until"
              type="datetime-local"
              value={until}
              aria-invalid={untilErr ? true : undefined}
              aria-describedby={untilErr ? 'pk-until-err' : undefined}
              onChange={(e) => setUntil(e.target.value)}
            />
            {untilErr ? (
              <p id="pk-until-err" role="alert" className="text-sm text-danger-text">
                {untilErr}
              </p>
            ) : null}
          </div>
          {refusal ? (
            <p role="alert" className="text-sm text-danger-text [overflow-wrap:anywhere]">
              {refusal}
            </p>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" id="pk-cancel" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" write data-act="keepout-save" data-group={group} data-user={user} disabled={busy}>
              Keep out
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function EndDialog({
  group,
  user,
  rule,
  current,
  open,
  onOpenChange,
}: {
  group: string;
  user: string;
  /** A rule group: the end is the added-by-hand entry's. */
  rule: boolean;
  /** The current end (ISO), if any. */
  current?: string | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const zone = useSession().time_zone || 'UTC';
  const { run } = useGroupAct(group);
  const [until, setUntil] = React.useState(() => isoToHubLocal(current, zone));
  const [problem, setProblem] = React.useState('');
  const [busy, setBusy] = React.useState(false);

  const send = async (clear: boolean) => {
    setProblem('');
    let iso: string | null = null;
    if (!clear) {
      try {
        iso = hubLocalToISO(until, zone);
      } catch (e) {
        setProblem(errText(e));
        return;
      }
      if (!iso) {
        setProblem('Pick a date and time first.');
        return;
      }
    }
    setBusy(true);
    try {
      await run(
        async () =>
          unwrap<WriteAnswer>(
            await api.PUT('/api/directory/groups/{group}/members/{username}/expiry', {
              params: { path: { group, username: user } },
              body: { until: iso } as never,
            })
          ),
        iso ? `${user} stays in ${group} until ${formatHubDateTime(iso, zone)}` : `${user} has no end in ${group}`
      );
    } catch (e) {
      setProblem(errText(e));
      setBusy(false);
      return;
    }
    setBusy(false);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeProps={PD_DIALOG_CLOSE} onOpenAutoFocus={focusCancel('pe-cancel')}>
        <DialogTitle id={PD_DIALOG_TITLE_ID} className="flex items-center gap-2">
          <Hourglass className="size-4" aria-hidden="true" />
          End of {user} in {group}
        </DialogTitle>
        <DialogDescription>
          {rule
            ? `When ${user}’s added-by-hand entry ends; after it the rule decides alone.`
            : `When ${user}’s membership ends.`}{' '}
          Now: {current ? formatHubDateTime(current, zone) : 'no end'}.
        </DialogDescription>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy) void send(false);
          }}
        >
          <div className="space-y-1">
            <Label htmlFor="pe-until">
              Ends at <span className="text-text-muted">(your time: {zone})</span>
            </Label>
            <Input
              id="pe-until"
              type="datetime-local"
              value={until}
              aria-invalid={problem ? true : undefined}
              aria-describedby={problem ? 'pe-until-err' : undefined}
              onChange={(e) => setUntil(e.target.value)}
            />
            {problem ? (
              <p id="pe-until-err" role="alert" className="text-sm text-danger-text [overflow-wrap:anywhere]">
                {problem}
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" id="pe-cancel" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            {current ? (
              <Button
                type="button"
                variant="outline"
                write
                data-act="end-clear"
                data-group={group}
                data-user={user}
                disabled={busy}
                onClick={() => void send(true)}
              >
                No end
              </Button>
            ) : null}
            <Button type="submit" write data-act="end-save" data-group={group} data-user={user} disabled={busy}>
              Set end
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
