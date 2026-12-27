'use client';

/**
 * <AppsCard>: the person's apps and per-person values (the mockup's
 * apps_card; the old personAppsHtml / personValuesHtml), from GET
 * /api/directory/users/{u}/apps, read once (can.apps: administrators).
 * Each app and value links to its Hub page in a new tab; each group to its
 * page here.
 */
import * as React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { AppWindow, ExternalLink, SlidersHorizontal } from 'lucide-react';
import { api, unwrap, type PersonAppsView, type PersonValue } from '@portcullis/api';
import {
  Mono,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  groupHref,
  hubHref,
  hubLinkProps,
  useDay,
  useMediaQuery,
  useSession,
} from '@portcullis/ui';
import { fromParts } from '../../lib/person/values';

export const personAppsKey = (u: string) => ['person-apps', u] as const;

function GroupLink({ name }: { name: string }) {
  return (
    <Link href={groupHref(name)} className="underline underline-offset-2">
      <Mono>{name}</Mono>
    </Link>
  );
}

/** A link to a Hub page in a new tab (text alone when hub_url isn't safe). The group pages (9c) use it too. */
export function HubLink({ path, children }: { path: string; children: React.ReactNode }) {
  const session = useSession();
  const href = hubHref(session, path);
  if (!href) return <>{children}</>;
  return (
    <a href={href} {...hubLinkProps(true)} className="inline-flex items-center gap-1 underline underline-offset-2">
      {children}
      <ExternalLink className="size-3.5" aria-hidden="true" />
      <span className="sr-only">(opens the Hub in a new tab)</span>
    </a>
  );
}

const enc = encodeURIComponent;

export function AppsCard({ user }: { user: string }) {
  const day = useDay();
  const wide = useMediaQuery('(min-width: 768px)');
  const q = useQuery({
    queryKey: personAppsKey(user),
    retry: false,
    queryFn: async () =>
      unwrap<PersonAppsView>(
        await api.GET('/api/directory/users/{username}/apps', { params: { path: { username: user } } })
      ),
  });
  const apps = q.data?.apps || [];
  const values = q.data?.values || [];
  return (
    <section
      aria-labelledby="pd-pp-apps-h"
      className="min-w-0 space-y-3 rounded-lg border border-border bg-surface p-4"
    >
      <h2 id="pd-pp-apps-h" className="flex items-center gap-2 text-lg font-semibold">
        <AppWindow className="size-4" aria-hidden="true" />
        Apps
      </h2>
      {q.isError ? (
        <p role="alert" className="text-sm text-danger-text">
          Can’t load the apps: {q.error instanceof Error ? q.error.message : String(q.error)}.
        </p>
      ) : q.isPending ? (
        <p className="text-sm text-text-muted">Loading…</p>
      ) : apps.length === 0 ? (
        <p className="text-sm text-text-muted">No apps.</p>
      ) : (
        <ul className="pd-pp-apps divide-y divide-border">
          {apps.map((a) => (
            <li key={a.instance} className="flex min-w-0 flex-wrap items-baseline gap-x-2 py-2 text-sm">
              <HubLink path={`/apps/instance/?id=${enc(a.instance)}`}>{a.name || a.instance}</HubLink>
              <span className="min-w-0 text-text-muted">
                {(a.via || []).length ? (
                  <>
                    via{' '}
                    {(a.via || []).map((v, i) => (
                      <React.Fragment key={v.group}>
                        {i ? ', ' : ''}
                        <GroupLink name={v.group} />
                        {v.until ? ` (until ${day(v.until)})` : ''}
                      </React.Fragment>
                    ))}
                  </>
                ) : (
                  'everyone signed in'
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      <h2 id="pd-pp-values-h" className="flex items-center gap-2 pt-2 text-lg font-semibold">
        <SlidersHorizontal className="size-4" aria-hidden="true" />
        Values
      </h2>
      <div className="pd-pp-values">
        {q.isError || q.isPending ? null : values.length === 0 ? (
          <p className="text-sm text-text-muted">No per-person values.</p>
        ) : wide ? (
          <Table aria-labelledby="pd-pp-values-h">
            <TableHeader>
              <TableRow>
                <TableHead scope="col">App · value</TableHead>
                <TableHead scope="col">Value</TableHead>
                <TableHead scope="col">From</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {values.map((v) => (
                <TableRow key={v.instance + '/' + v.key}>
                  <TableCell>{valueName(v)}</TableCell>
                  <TableCell>
                    <ValueLink v={v} />
                  </TableCell>
                  <TableCell className="text-text-muted">
                    <From v={v} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <ul aria-labelledby="pd-pp-values-h" className="space-y-2">
            {values.map((v) => (
              <li key={v.instance + '/' + v.key} className="min-w-0 rounded border border-border p-3 text-sm">
                <p className="font-medium">{valueName(v)}</p>
                <p>
                  <ValueLink v={v} />
                </p>
                <p className="text-text-muted">
                  <From v={v} />
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

const valueName = (v: PersonValue) => `${v.app || v.instance} · ${v.label || v.key}`;

function ValueLink({ v }: { v: PersonValue }) {
  return (
    <HubLink path={`/apps/instance/?id=${enc(v.instance)}&tab=settings&opt=${enc(v.key)}`}>{String(v.value)}</HubLink>
  );
}

function From({ v }: { v: PersonValue }) {
  const parts = fromParts(v);
  if (!parts.length) return <>{v.from || '—'}</>;
  const groups = parts.some((p) => 'group' in p);
  return (
    <>
      {groups ? 'from ' : ''}
      {parts.map((p, i) => (
        <React.Fragment key={i}>
          {i ? ', ' : ''}
          {'group' in p ? <GroupLink name={p.group} /> : p.text}
        </React.Fragment>
      ))}
    </>
  );
}
