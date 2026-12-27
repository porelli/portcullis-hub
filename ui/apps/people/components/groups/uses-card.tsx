'use client';

/**
 * <UsesCard>: what uses a group (the old usesHtml: apps, setting rows,
 * delegated permissions, SSH) and, for a group that isn't built-in, what
 * deleting it removes plus Delete group… (typed name).
 */
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, unwrap } from '@portcullis/api';
import { Button, invalidateDirectory, toast, typedConfirm, useGuardedNavigate } from '@portcullis/ui';
import { HubLink } from '../person/apps-card';
import { deleteWhat, permLabel, type GroupUses } from '../../lib/groups/impact';
import type { DirGroup } from '../../lib/groups/rows';
import { groupUsesKey } from './use-group-act';

const ROLE_TEXT: Record<string, string> = {
  access: 'access group',
  admin: 'admin group',
  privileged: 'privileged values',
};
const SCOPE_TEXT: Record<string, string> = { person: 'per-person row', group: 'group record', instance: 'app setting' };

const enc = encodeURIComponent;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const muted = 'text-sm text-text-muted';

export function UsesCard({ g }: { g: DirGroup }) {
  const router = useRouter();
  const qc = useQueryClient();
  const go = useGuardedNavigate();
  const q = useQuery({
    queryKey: groupUsesKey(g.name),
    retry: false,
    queryFn: async () =>
      unwrap<GroupUses>(await api.GET('/api/directory/groups/{group}/uses', { params: { path: { group: g.name } } })),
  });
  const uses = q.data ?? null;

  const del = () =>
    void typedConfirm({
      expected: g.name,
      title: `Delete ${g.name}?`,
      body: deleteWhat(g, uses) + ' This can’t be undone.',
      confirmLabel: 'Delete group',
      danger: true,
      holdWhileBusy: true,
      onApprove: async () => {
        await unwrap(
          await api.DELETE('/api/directory/groups/{group}', {
            params: { path: { group: g.name } },
            body: { confirm: g.name } as never,
          })
        );
        toast.success(`Deleted ${g.name}`);
        router.replace('/groups/');
        void invalidateDirectory(qc);
      },
      // A refusal (in use, not allowed, directory down) stays in the dialog.
      refusal: (e) => (
        <p role="alert" className="text-sm text-danger-text [overflow-wrap:anywhere]">
          {errText(e)}
        </p>
      ),
    });

  let list: React.ReactNode = null;
  if (q.isError) {
    list = (
      <p className={muted}>
        Can’t load what uses {g.name}: {errText(q.error)}
      </p>
    );
  } else if (q.isPending) {
    list = <p className={muted}>Loading…</p>;
  } else if (uses) {
    const empty = !uses.apps.length && !uses.settings.length && !uses.permissions.length && !uses.ssh.length;
    list = empty ? (
      <p className={muted}>Nothing uses this group.</p>
    ) : (
      <ul className="pd-uses grid gap-1.5 [overflow-wrap:anywhere]">
        {uses.apps.map((a) => (
          <li key={'a:' + a.instance + ':' + a.role}>
            <HubLink path={`/apps/instance/?id=${enc(a.instance)}`}>{a.name || a.instance}</HubLink>{' '}
            <span className={muted}>{ROLE_TEXT[a.role] || a.role}</span>
          </li>
        ))}
        {uses.settings.map((s, i) => (
          <li key={'s:' + i}>
            <HubLink path={`/apps/instance/?id=${enc(s.instance)}&tab=settings&opt=${enc(s.key)}`}>
              {(s.app || s.instance) + ' › ' + (s.label || s.key)}
            </HubLink>
            : {s.value} <span className={muted}>{SCOPE_TEXT[s.scope] || s.scope}</span>
          </li>
        ))}
        {uses.permissions.map((p) => (
          <li key={'p:' + p}>
            <button
              type="button"
              data-act="goto-setup"
              className="min-h-[var(--pc-touch)] underline underline-offset-2"
              onClick={() => void go('/setup/')}
            >
              {permLabel(p)}
            </button>{' '}
            <span className={muted}>delegated permission</span>
          </li>
        ))}
        {uses.ssh.length ? <li data-gp-ssh="">SSH: {uses.ssh.join(', ')}</li> : null}
      </ul>
    );
  }

  return (
    <section
      aria-labelledby="pd-gp-uses-h"
      className="min-w-0 space-y-3 rounded-lg border border-border bg-surface p-4"
    >
      <h2 id="pd-gp-uses-h" className="text-lg font-semibold">
        Used by
      </h2>
      {list}
      {g.builtin ? null : (
        <div className="grid gap-2 border-t border-border pt-3">
          <p className={muted}>{deleteWhat(g, q.isError ? null : uses)}</p>
          <div>
            <Button
              type="button"
              variant="danger"
              size="sm"
              write
              data-act="gp-delete"
              data-group={g.name}
              disabled={q.isPending}
              onClick={del}
            >
              Delete group…
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
