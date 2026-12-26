'use client';

/**
 * <AddToGroupDialog>: "Add <u> to a group" (the mockup's add_group_dlg;
 * the old openAddToGroup / addToGroupPick). A group is picked, then its
 * page opens with the person picked under Add people (9c reads ?pick=),
 * not added yet. Only a group the person can be added to is accepted, in
 * any case; anything else is refused inline and nothing opens.
 */
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight } from 'lucide-react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Mono,
  PD_DIALOG_CLOSE,
  PD_DIALOG_TITLE_ID,
  PickInput,
  groupHref,
} from '@portcullis/ui';

/** A group as the directory view draws it (both views). */
export interface CandidateGroup {
  name: string;
  members?: string[];
  builtin?: boolean;
  admin?: boolean;
  rule?: unknown;
  matches?: string[];
}

export interface AddToGroupDialogProps {
  user: string;
  groups: readonly CandidateGroup[];
  /** The groups that grant a directory permission. */
  permissionGroups: ReadonlySet<string>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const lc = (s: string) => s.toLowerCase();

/** The groups user can be added to: not a member yet. */
export function addToGroupCandidates(groups: readonly CandidateGroup[], user: string): CandidateGroup[] {
  return groups.filter((g) => !(g.members || []).some((m) => lc(m) === lc(user)));
}

/** The words of a candidate (the mockup's listbox lines). */
export function candidateWords(g: CandidateGroup, user: string, permissionGroups: ReadonlySet<string>): string {
  let k: string;
  if (g.rule) {
    k = (g.matches || []).some((m) => lc(m) === lc(user))
      ? 'rule-based, matches the rule'
      : 'rule-based, doesn’t match the rule: a reason is asked on its page';
  } else k = g.builtin ? 'built-in' : 'manual';
  if (g.admin) k += ', administrators';
  if (permissionGroups.has(g.name)) k += ' · permission group';
  return k;
}

/** The typed group among the candidates (any case) → {group}; nothing typed → {}; else {error}. */
export function addToGroupPick(
  cands: readonly CandidateGroup[],
  all: readonly CandidateGroup[],
  typed: string,
  user: string
): { group?: string; error?: string } {
  const v = typed.trim();
  if (!v) return {};
  const g = cands.find((x) => lc(x.name) === lc(v));
  if (g) return { group: g.name };
  if (all.some((x) => lc(x.name) === lc(v))) return { error: `${v} isn’t a group ${user} can be added to.` };
  return { error: `No such group: ${v}.` };
}

export function AddToGroupDialog({ user, groups, permissionGroups, open, onOpenChange }: AddToGroupDialogProps) {
  const router = useRouter();
  const [typed, setTyped] = React.useState('');
  const [err, setErr] = React.useState('');
  const cands = addToGroupCandidates(groups, user);
  const exclude = groups.filter((g) => !cands.includes(g)).map((g) => g.name);
  const match = cands.find((g) => lc(g.name) === lc(typed.trim()));

  // Each opening starts empty (state adjusted while rendering, not in an effect).
  const [wasOpen, setWasOpen] = React.useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setTyped('');
      setErr('');
    }
  }

  const go = () => {
    const p = addToGroupPick(cands, groups, typed, user);
    if (!p.group) {
      setErr(p.error || 'Choose a group.');
      return;
    }
    onOpenChange(false);
    router.push(`${groupHref(p.group)}&pick=${encodeURIComponent(user)}`);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeProps={PD_DIALOG_CLOSE} className="max-md:inset-0 max-md:max-w-none max-md:translate-none">
        <DialogTitle id={PD_DIALOG_TITLE_ID}>Add {user} to a group</DialogTitle>
        <DialogDescription>
          Pick a group: its page opens with <Mono>{user}</Mono> picked under Add people, <b>not added yet</b>. Set the
          end there (and, on a rule-based group, the reason), then press Add.
        </DialogDescription>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            go();
          }}
        >
          <div data-pick="group" data-user={user}>
            <PickInput
              kind="group"
              id="pa-group"
              label="Group"
              value={typed}
              exclude={exclude}
              onChange={(v) => {
                setTyped(v);
                setErr('');
              }}
            />
          </div>
          {match && <p className="text-sm text-text-muted">{candidateWords(match, user, permissionGroups)}</p>}
          {err && (
            <p role="alert" className="text-sm text-danger-text">
              {err}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" data-act="add-to-group-go" data-user={user}>
              Continue on the group’s page
              <ArrowRight className="size-4" aria-hidden="true" />
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
