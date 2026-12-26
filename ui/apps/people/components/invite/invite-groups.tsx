'use client';

/**
 * <InviteGroups> (administrators; web/directory.js inviteFormHtml's
 * groups and inviteRuleHtml): one checkbox per offered group, the tags
 * "rule-based" and "admin" as words, and under the list a box per ticked
 * rule-based group with its rule and either "they match" or the required
 * reason. The rule check is a hint (matchesNewPerson); the Hub refuses a
 * pick that needs a reason and has none.
 */
import * as React from 'react';
import { AlertTriangle, Zap } from 'lucide-react';
import { Input, Label, Mono } from '@portcullis/ui';
import { matchesNewPerson, type InviteGroup, type InviteProblem } from '../../lib/invite';

export type InviteGroupsProps = {
  groups: InviteGroup[];
  picked: string[];
  reasons: Record<string, string>;
  problem: InviteProblem | null;
  onPick: (group: string, on: boolean) => void;
  onReason: (group: string, reason: string) => void;
};

const CHOICE = 'flex items-start gap-2 py-1';
// A tag inside the label (Badge is a <div>, which a label can't hold).
const PILL = 'inline-flex items-center gap-1 rounded-full bg-surface-2 px-2 py-0.5 text-xs font-medium text-text';

export function InviteGroups({ groups, picked, reasons, problem, onPick, onReason }: InviteGroupsProps) {
  const ids = React.useId();
  const on = new Set(picked);
  const ruled = groups.filter((g) => g.rule && on.has(g.name));
  return (
    <fieldset className="pd-fieldset min-w-0">
      <legend className="mb-1 text-sm font-semibold">Groups</legend>
      {groups.length ? (
        <div className="pd-checks flex flex-col">
          {groups.map((g, i) => (
            <div key={g.name}>
              <label className={CHOICE} style={{ minHeight: 'var(--pc-touch)' }}>
                <input
                  type="checkbox"
                  name="nu-group"
                  value={g.name}
                  data-on="inv-group"
                  data-rule={g.rule ? '1' : undefined}
                  checked={on.has(g.name)}
                  onChange={(e) => onPick(g.name, e.target.checked)}
                  aria-describedby={g.admin ? `${ids}a${i}` : undefined}
                  className="mt-1 h-5 w-5 shrink-0"
                />
                <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <Mono className="break-all">{g.name}</Mono>
                  {g.rule ? (
                    <span className={PILL}>
                      <Zap className="h-3 w-3" aria-hidden="true" />
                      rule-based
                    </span>
                  ) : null}
                  {g.admin ? <span className={PILL}>admin</span> : null}
                </span>
              </label>
              {g.admin ? (
                <p id={`${ids}a${i}`} className="pl-7 text-sm text-text-muted">
                  Administrator group: the person is onboarded from the server (<code>./portcullis invite</code>), not
                  with a link.
                </p>
              ) : null}
            </div>
          ))}
        </div>
      ) : (
        <p className="text-sm text-text-muted">No groups yet.</p>
      )}
      {ruled.map((g) => (
        <RuleBox
          key={g.name}
          g={g}
          id={`${ids}r-${g.name}`}
          reason={reasons[g.name] || ''}
          problem={problem && problem.field === `reason:${g.name}` ? problem.text : ''}
          onReason={(v) => onReason(g.name, v)}
        />
      ))}
    </fieldset>
  );
}

function RuleBox({
  g,
  id,
  reason,
  problem,
  onReason,
}: {
  g: InviteGroup;
  id: string;
  reason: string;
  problem: string;
  onReason: (v: string) => void;
}) {
  const match = matchesNewPerson(g.rule?.expr);
  return (
    <div className="pd-inv-rule mt-2 rounded border border-border bg-surface-2 p-3" data-rg={g.name}>
      <div className="text-sm break-words">
        <Mono>{g.name}</Mono> <code className="pd-rule-text break-words">{g.rule?.text}</code>
      </div>
      {match ? (
        <p className="mt-1 text-sm text-text-muted">they match the rule: nothing else needed.</p>
      ) : (
        <>
          <p className="mt-1 mb-2 text-sm text-text-muted">
            They won’t match the rule (a new account has no details yet), so they are added by hand.
          </p>
          <Label htmlFor={id}>
            Reason <span className="text-text-muted">(required)</span>
          </Label>
          <Input
            id={id}
            className="mt-1"
            maxLength={500}
            placeholder="why?"
            autoComplete="off"
            data-reason-for={g.name}
            value={reason}
            onChange={(e) => onReason(e.target.value)}
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? `${id}-err` : undefined}
          />
          {problem ? (
            <p id={`${id}-err`} role="alert" className="mt-1 text-sm text-danger-text">
              {problem}
            </p>
          ) : null}
        </>
      )}
      {g.adds_blocked ? (
        <p className="mt-1 flex items-start gap-1 text-xs text-text-muted">
          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
          <span>{g.adds_blocked}</span>
        </p>
      ) : null}
    </div>
  );
}
