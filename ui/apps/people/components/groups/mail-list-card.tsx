'use client';

/**
 * <MailListCard>: a group as a mail list (the old groupMailHtml /
 * loadGroupMail). It reads GET /api/mail/settings on the people listener
 * (its reduced answer: mail, kubernetes, domains and lists) and isn't drawn
 * when that can't be read, mail is off or the Hub runs on Kubernetes.
 */
import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, unwrap, type GroupMailListBody, type GroupMailView } from '@portcullis/api';
import { Button, confirm } from '@portcullis/ui';
import { useGroupAct, MAIL_SETTINGS_KEY, type WriteAnswer } from './use-group-act';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const muted = 'text-sm text-text-muted';
const selectClass =
  'min-h-[var(--pc-touch)] rounded-md border border-border bg-surface px-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';

export function MailListCard({ group }: { group: string }) {
  const q = useQuery({
    queryKey: MAIL_SETTINGS_KEY,
    retry: false,
    queryFn: async () => unwrap<GroupMailView>(await api.GET('/api/mail/settings')),
  });
  const s = q.data;
  if (!s || s.mail !== 'on' || s.kubernetes) return null;
  return (
    <section
      data-gp-mail={group}
      aria-labelledby="pd-gp-mail-h"
      className="min-w-0 space-y-3 rounded-lg border border-border bg-surface p-4"
    >
      <h2 id="pd-gp-mail-h" className="text-lg font-semibold">
        Mail list
      </h2>
      <MailListBody key={JSON.stringify(s.lists.find((l) => l.group === group) || null)} group={group} s={s} />
    </section>
  );
}

function MailListBody({ group, s }: { group: string; s: GroupMailView }) {
  const { run } = useGroupAct(group);
  const doms = (s.domains || []).filter((d) => d.state === 'on');
  const cur = (s.lists || []).find((l) => l.group === group);
  // A list on a domain that isn't on keeps it: moving a list is an explicit pick.
  const [domain, setDomain] = React.useState(() => cur?.domain || doms[0]?.name || '');
  const stays = cur && !doms.some((d) => d.name === cur.domain) ? cur.domain : '';
  const staysState = (s.domains || []).find((d) => d.name === stays)?.state === 'draining' ? 'draining' : 'off';
  // The Hub refuses any save on a domain that isn't on.
  const stuck = !!stays && domain === stays;
  const [posting, setPosting] = React.useState<'members' | 'anyone'>(cur?.posting === 'anyone' ? 'anyone' : 'members');
  const [problem, setProblem] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const lower = group.toLowerCase();

  const put = (body: GroupMailListBody) =>
    api.PUT('/api/directory/groups/{group}/mail-list', { params: { path: { group } }, body });

  const save = async () => {
    setProblem('');
    setBusy(true);
    try {
      await run(
        async () => unwrap<WriteAnswer>(await put({ enabled: true, domain, posting })),
        `${group} is a list at ${lower}@${domain}.`
      );
    } catch (e) {
      setProblem(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const stop = () => {
    setProblem('');
    void confirm({
      title: `Stop the list of ${group}?`,
      body: `Mail to ${cur?.address || lower + '@…'} bounces from now on.`,
      cancelLabel: 'Cancel',
      confirmLabel: 'Stop the list',
      danger: true,
      onApprove: async () => {
        try {
          await run(
            async () => unwrap<WriteAnswer>(await put({ enabled: false, domain: '', posting: '' })),
            `The list of ${group} is stopped.`
          );
        } catch (e) {
          setProblem(errText(e));
        }
      },
    });
  };

  const stopButton = cur ? (
    <Button type="button" variant="ghost" size="sm" write data-act="mail-list-off" data-group={group} onClick={stop}>
      Stop the list…
    </Button>
  ) : null;

  return (
    <div data-gp-mail-body="" className="grid gap-3">
      {cur ? (
        <p data-gp-mail-current="" className="[overflow-wrap:anywhere]">
          A list at <span className="font-mono">{cur.address}</span> ·{' '}
          {cur.posting === 'anyone' ? 'anyone may post' : 'members only'}
        </p>
      ) : (
        <p className={muted}>
          A list delivers to every member’s mailbox at <span className="font-mono">{lower}@&lt;domain&gt;</span>.
        </p>
      )}
      {doms.length === 0 ? (
        <>
          <p className={muted}>Mail isn’t on for any domain.</p>
          {stopButton ? <div className="flex flex-wrap gap-2">{stopButton}</div> : null}
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <label htmlFor="pd-gp-mail-dom" className="text-sm font-medium">
              Domain
            </label>
            <select
              id="pd-gp-mail-dom"
              data-gp-mail-domain=""
              className={selectClass}
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
            >
              {stays ? (
                <option value={stays} disabled>
                  {stays} ({staysState})
                </option>
              ) : null}
              {doms.map((d) => (
                <option key={d.name} value={d.name}>
                  {d.name}
                </option>
              ))}
            </select>
            <label htmlFor="pd-gp-mail-post" className="text-sm font-medium">
              Who may post
            </label>
            <select
              id="pd-gp-mail-post"
              data-gp-mail-posting=""
              className={selectClass}
              value={posting}
              onChange={(e) => setPosting(e.target.value === 'anyone' ? 'anyone' : 'members')}
            >
              <option value="members">members only</option>
              <option value="anyone">anyone</option>
            </select>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              write
              data-act="mail-list-on"
              data-group={group}
              disabled={busy || !domain || stuck}
              aria-describedby={stuck ? 'pd-gp-mail-stuck' : undefined}
              onClick={() => void save()}
            >
              {cur ? 'Save the list' : 'Make this group a list'}
            </Button>
            {stopButton}
          </div>
          {stuck ? (
            <p id="pd-gp-mail-stuck" className={`${muted} [overflow-wrap:anywhere]`}>
              {stays} is {staysState}: pick a domain that is on to change this list.
            </p>
          ) : null}
        </>
      )}
      {problem ? (
        <p role="alert" className="text-sm text-danger-text [overflow-wrap:anywhere]">
          {problem}
        </p>
      ) : null}
    </div>
  );
}
