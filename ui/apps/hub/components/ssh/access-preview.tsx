'use client';

/**
 * <AccessPreview> (web/ssh.js renderAccess(); Access mockup (c), Access
 * preview): SSH access → Access preview, ACCESS_SLOTS.ssh.access.
 *
 * - Who can reach a (Host group / Host / Person), Name (<Input list>
 *   suggesting host groups, hosts or usernames, matching the kind), Only as
 *   root (or with sudo), and Show.
 * - The URL is the shown preview: Show calls go() with ?kind=, ?name= and
 *   ?root=1 (replaceState), and the slot reads GET
 *   /api/ssh/{kind}/{name}/access[?root=1] for the parameters it gets, so
 *   Who can reach's Open in Access preview lands filled in and shown.
 * - <AccessTable> shows the rows; a refusal shows inline (role="alert").
 */
import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, unwrap, type AccessRow } from '@portcullis/api';
import { Button, Input, Label, Skeleton } from '@portcullis/ui';
import { useDirectoryUsernames, useHostGroups, useSSHHosts } from '../../lib/access/queries';
import type { SlotProps } from '../access/slots';
import { AccessTable } from './access-table';

export type PreviewKind = 'hostgroups' | 'hosts' | 'people';

export const PREVIEW_KINDS: readonly (readonly [PreviewKind, string])[] = [
  ['hostgroups', 'Host group'],
  ['hosts', 'Host'],
  ['people', 'Person'],
];

/** ?kind=: an unknown value is a host group, as the old select's first option. */
export function previewKind(q: string | null | undefined): PreviewKind {
  return PREVIEW_KINDS.find(([k]) => k === q)?.[0] ?? 'hostgroups';
}

interface Shown {
  kind: PreviewKind;
  name: string;
  root: boolean;
}

async function readAccess({ kind, name, root }: Shown): Promise<AccessRow[]> {
  const query = root ? { root: '1' as const } : undefined;
  const r =
    kind === 'people'
      ? await api.GET('/api/ssh/people/{u}/access', { params: { path: { u: name }, query } })
      : kind === 'hosts'
        ? await api.GET('/api/ssh/hosts/{id}/access', { params: { path: { id: name }, query } })
        : await api.GET('/api/ssh/hostgroups/{id}/access', { params: { path: { id: name }, query } });
  return (await unwrap<{ rows: AccessRow[] }>(r)).rows || [];
}

export function AccessPreview({ params, go }: SlotProps) {
  const ids = React.useId();
  const shown: Shown = { kind: previewKind(params.kind), name: params.name.trim(), root: params.root === '1' };
  const [kind, setKind] = React.useState<PreviewKind>(shown.kind);
  const [name, setName] = React.useState(params.name);
  const [root, setRoot] = React.useState(shown.root);
  // The parameters changed from outside (a link while the page is open):
  // the fields follow (React's derived-state pattern).
  const key = `${shown.kind}|${params.name}|${shown.root}`;
  const [seen, setSeen] = React.useState(key);
  if (key !== seen) {
    setSeen(key);
    setKind(shown.kind);
    setName(params.name);
    setRoot(shown.root);
  }

  const groupsQ = useHostGroups({ enabled: kind === 'hostgroups' });
  const hostsQ = useSSHHosts({ enabled: kind === 'hosts' });
  const people = useDirectoryUsernames();
  const suggestions =
    kind === 'people'
      ? people
      : kind === 'hosts'
        ? (hostsQ.data || []).map((h) => h.id)
        : (groupsQ.data || []).map((g) => g.id);

  const q = useQuery({
    enabled: !!shown.name,
    queryKey: ['ssh', 'access-preview', shown.kind, shown.name, shown.root],
    queryFn: () => readAccess(shown),
  });

  const show = () => {
    const n = name.trim();
    if (!n) return;
    go({ section: 'ssh', sub: 'access', params: { kind, name: n, root: root ? '1' : '' } });
  };

  return (
    <div className="min-w-0 space-y-4">
      <form
        className="flex min-w-0 flex-col gap-3 md:flex-row md:flex-wrap md:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          show();
        }}
      >
        <fieldset className="min-w-0 space-y-1">
          <legend className="text-sm font-medium">Who can reach a</legend>
          <div className="flex flex-wrap gap-1">
            {PREVIEW_KINDS.map(([k, label]) => (
              <label
                key={k}
                className="flex min-h-[var(--pc-touch)] items-center gap-2 rounded border border-border px-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/10"
              >
                <input
                  type="radio"
                  name={`${ids}-kind`}
                  value={k}
                  checked={kind === k}
                  onChange={() => setKind(k)}
                  className="h-4 w-4"
                />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="min-w-0 space-y-1 md:w-64">
          <Label htmlFor={`${ids}-name`}>Name</Label>
          <Input
            id={`${ids}-name`}
            list={`${ids}-list`}
            className="font-mono"
            placeholder="web, web-1 or a username"
            autoComplete="off"
            spellCheck={false}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <datalist id={`${ids}-list`}>
            {suggestions.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        </div>
        <label className="flex min-h-[var(--pc-touch)] items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4" checked={root} onChange={(e) => setRoot(e.target.checked)} />
          <span>Only as root (or with sudo)</span>
        </label>
        <Button type="submit" className="max-md:w-full">
          Show
        </Button>
      </form>
      {shown.name &&
        (q.error ? (
          <p role="alert" className="break-words text-sm text-danger-text">
            {q.error.message}
          </p>
        ) : q.data ? (
          <AccessTable rows={q.data} />
        ) : (
          <Skeleton className="h-24 w-full" />
        ))}
    </div>
  );
}
