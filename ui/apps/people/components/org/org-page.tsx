'use client';

/**
 * /org/: the org chart (the old Org tab, directory.js renderOrg; the
 * mockups' org and org_empty). Computed in the browser from the shared
 * directory read's users[].attrs and cycles, by one person field ("Chart
 * by" when there are several; the choice lasts for this page load). Under
 * the tree: the people with no manager and no reports, the manager loops
 * (amber, with the words) and anyone left over. For everyone signed in.
 */
import * as React from 'react';
import Link from 'next/link';
import { Network, Settings, TriangleAlert } from 'lucide-react';
import { Button, EmptyState, Mono, useRoles, type AnyDirectoryView } from '@portcullis/ui';
import {
  buildChart,
  chartField,
  personFields,
  reportsNote,
  type Chart,
  type OrgNode as Node,
} from '../../lib/org/chart';
import { CARD, SELECT, TOUCH } from '../../lib/classes';
import { DirectoryGate } from './directory-gate';
import { OrgNode } from './org-node';

/** The indent of nesting level depth (0 = a root's reports): phones stop after 4 levels, wider screens after 12. */
export function indent(depth: number): string {
  if (depth <= 0) return '';
  // 16 px a level (a margin and a padding of 8, the line between them).
  const phone = depth <= 4 ? 'ml-2 pl-2 border-l' : 'ml-0 pl-0 border-l-0';
  const wide = depth <= 12 ? 'md:ml-3 md:pl-3 md:border-l' : 'md:ml-0 md:pl-0 md:border-l-0';
  return `border-border ${phone} ${wide}`;
}

type Ctx = { chart: Chart; display: Map<string, string> };

function Tree({ nodes, depth, ctx }: { nodes: Node[]; depth: number; ctx: Ctx }) {
  return (
    <ul data-depth={depth} className={indent(depth) || undefined}>
      {nodes.map((n) => (
        <li key={n.username}>
          <OrgNode
            username={n.username}
            display={ctx.display.get(n.username)}
            note={reportsNote(n.reports.length)}
            loop={ctx.chart.inLoop.has(n.username)}
          />
          {n.reports.length ? <Tree nodes={n.reports} depth={depth + 1} ctx={ctx} /> : null}
        </li>
      ))}
    </ul>
  );
}

function NoPersonField({ admin }: { admin: boolean }) {
  return (
    <EmptyState title="No org chart yet" headingLevel={2} className="rounded-lg border border-border bg-surface">
      <Network className="mx-auto mb-2 h-8 w-8 text-text-muted" aria-hidden="true" />
      <p className="text-sm text-text-muted">
        No person field yet, so there is no org chart.
        {admin ? (
          <>
            {' '}
            Add a “manager” field of kind <i>person</i> under Setup.
          </>
        ) : null}
      </p>
      {admin ? (
        <div className="mt-3">
          <Button asChild variant="outline">
            <Link href="/setup/" style={TOUCH}>
              <Settings className="h-4 w-4" aria-hidden="true" />
              Open Setup
            </Link>
          </Button>
        </div>
      ) : null}
    </EmptyState>
  );
}

function OrgChart({ dir }: { dir: AnyDirectoryView }) {
  const { admin } = useRoles();
  const pf = React.useMemo(() => personFields(dir.fields), [dir.fields]);
  const [pick, setPick] = React.useState<string | null>(null);
  const field = chartField(pf, pick);
  const people = dir.users;
  const cycles = dir.cycles;
  const chart = React.useMemo(() => (field ? buildChart(people || [], field, cycles) : null), [people, field, cycles]);
  const display = React.useMemo(() => new Map((people || []).map((u) => [u.username, u.display_name || ''])), [people]);

  if (!field || !chart) {
    return <NoPersonField admin={admin} />;
  }
  const label = pf.find((f) => f.name === field)?.label || field;
  const ctx: Ctx = { chart, display };
  return (
    <>
      <p className="-mt-3 text-sm text-text-muted [overflow-wrap:anywhere]">
        Who reports to whom, by the {label} field
      </p>
      {pf.length > 1 ? (
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="pd-orgfield" className="text-sm">
            Chart by
          </label>
          <select
            id="pd-orgfield"
            data-on="org-field"
            className={SELECT}
            style={TOUCH}
            value={field}
            onChange={(e) => setPick(e.target.value)}
          >
            {pf.map((f) => (
              <option key={f.name} value={f.name}>
                {f.label}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      <section aria-label="Org chart" className={`card pd-orgtree ${CARD}`}>
        {chart.tree.length ? (
          <Tree nodes={chart.tree} depth={0} ctx={ctx} />
        ) : (
          <p className="text-sm text-text-muted [overflow-wrap:anywhere]">Nobody has a {field} yet.</p>
        )}
      </section>
      {chart.alone.length ? (
        <section aria-labelledby="pd-org-alone-h" className="space-y-2">
          <h2 id="pd-org-alone-h" className="text-sm font-semibold [overflow-wrap:anywhere]">
            No {field}, no reports
          </h2>
          <div className={CARD}>
            <ul>
              {chart.alone.map((n) => (
                <li key={n}>
                  <OrgNode username={n} display={display.get(n)} loop={chart.inLoop.has(n)} />
                </li>
              ))}
            </ul>
          </div>
        </section>
      ) : null}
      {chart.loops.length ? (
        <section aria-labelledby="pd-org-loops-h" className="space-y-2">
          <h2 id="pd-org-loops-h" className="flex items-center gap-1.5 text-sm font-semibold text-warn-text">
            <TriangleAlert className="h-4 w-4" aria-hidden="true" />
            Manager loops
          </h2>
          <p className="text-sm text-text-muted [overflow-wrap:anywhere]">
            These people’s {field} chain goes round in a circle; change one of them to break it.
          </p>
          {chart.loops.map((l) => (
            <div key={l.members.join(' ')} className={`pd-loopcard ${CARD} space-y-1`}>
              <Mono className="block text-sm text-text-muted [overflow-wrap:anywhere]">
                {[...l.members, l.members[0]].join(' → ')}
              </Mono>
              <ul>
                {l.members.map((m) => {
                  const below = l.reports[m] || [];
                  return (
                    <li key={m}>
                      <OrgNode username={m} display={display.get(m)} note={`reports to ${l.reportsTo[m] ?? ''}`} loop />
                      {below.length ? <Tree nodes={below} depth={1} ctx={ctx} /> : null}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </section>
      ) : null}
      {chart.others.length ? (
        <section aria-labelledby="pd-org-others-h" className="space-y-2">
          <h2 id="pd-org-others-h" className="text-sm font-semibold">
            Others
          </h2>
          <div className={CARD}>
            <ul>
              {chart.others.map((n) => (
                <li key={n}>
                  <OrgNode
                    username={n}
                    display={display.get(n)}
                    note={chart.managerOf[n] ? `reports to ${chart.managerOf[n]}` : undefined}
                    loop={chart.inLoop.has(n)}
                  />
                </li>
              ))}
            </ul>
          </div>
        </section>
      ) : null}
    </>
  );
}

export function OrgPage() {
  return (
    <section className="min-w-0 space-y-4 p-4 md:p-6">
      <h1 className="text-xl font-semibold">Org chart</h1>
      <DirectoryGate>{(dir) => <OrgChart dir={dir} />}</DirectoryGate>
    </section>
  );
}
