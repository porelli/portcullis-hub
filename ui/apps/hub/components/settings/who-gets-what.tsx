'use client';

/**
 * <WhoGetsWhat o pop op previewError name>: a person-scope option's "who
 * gets what" (data-who="<key>", the list data-who-list="<key>"), as the
 * mockup draws it: "Who gets what · 9 people", a search (data-who-search:
 * user, value or why), each person's value and why (group names link to
 * the group's page on people.<domain>, in a new tab: following one never
 * drops the draft), Previous / Next (who-prev / who-next) with "1–3 of
 * 9", and the old notes ("Loading the preview…", "Nobody matches.", "2
 * members of guests have no access to … and get nothing.").
 *
 * The Hub resolves (ruling R13): this only shows the preview's people.
 */
import * as React from 'react';
import type { OptionPreview, OptionView, PopulationView } from '@portcullis/api';
import { Button, Input, useSession } from '@portcullis/ui';
import { peopleGroupHref } from '../../lib/apps/people';
import { type WhyPart, noAccessLines, whoGetsWhat, whoNote } from '../../lib/settings/groups';
import { UNRESOLVED, plural } from '../../lib/settings/values';

export interface WhoGetsWhatProps {
  o: OptionView;
  /** The preview's population, else the panel's. */
  pop: PopulationView;
  /** The preview of o (undefined: none yet). */
  op?: OptionPreview;
  /** The preview's error ('' for none). */
  previewError?: string;
  /** The app's name (the no-access lines). */
  name: string;
}

const LINK = 'font-mono underline';

export function WhoGetsWhat({ o, pop, op, previewError = '', name }: WhoGetsWhatProps) {
  const [q, setQ] = React.useState('');
  const [page, setPage] = React.useState(0);
  const { people_url: peopleURL } = useSession();
  const link = (g: string) => (
    <a className={LINK} href={peopleGroupHref(peopleURL, g)} target="_blank" rel="noopener">
      {g}
    </a>
  );
  const note = whoNote(o, pop, op, q, previewError);
  const w = pop.why || !op ? null : whoGetsWhat(o, op, q, page);
  const why = (parts: WhyPart[]) =>
    parts.map((x, i) => <React.Fragment key={i}>{'group' in x ? link(x.group) : x.text}</React.Fragment>);

  return (
    <div data-who={o.key} className="min-w-0 rounded border border-border">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <span>
          <b>Who gets what</b> · {plural(pop.count || 0, 'person', 'people')}
        </span>
        <span className="flex-1" />
        <Input
          type="search"
          data-who-search=""
          data-key={o.key}
          aria-label="Search people"
          placeholder="search…"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPage(0);
          }}
          onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
          className="w-40 max-w-full"
        />
      </div>
      <div data-who-list={o.key} className="flex flex-col">
        {note && <p className="px-3 py-2 text-sm text-text-muted">{note}</p>}
        {w && w.rows.length > 0 && (
          <ul className="flex flex-col">
            {w.rows.map((r) => (
              <li key={r.user} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-2">
                <span className="font-medium">{r.user}</span>
                <span className={r.value === UNRESOLVED ? 'text-warn-text' : undefined}>{r.value}</span>
                <span className="min-w-0 break-words text-sm text-text-muted">{why(r.why)}</span>
              </li>
            ))}
          </ul>
        )}
        {w && w.pages > 1 && (
          <div className="flex flex-wrap items-center gap-2 border-t border-border px-3 py-2">
            <Button type="button" variant="ghost" size="sm" data-action="who-prev" data-key={o.key} disabled={w.page === 0} onClick={() => setPage(w.page - 1)}>
              Previous
            </Button>
            <span className="text-sm text-text-muted">{w.range}</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-action="who-next"
              data-key={o.key}
              disabled={w.page >= w.pages - 1}
              onClick={() => setPage(w.page + 1)}
            >
              Next
            </Button>
          </div>
        )}
        {op &&
          !pop.why &&
          noAccessLines(op, name).map((l) => (
            <p key={l.group} className="px-3 py-2 text-sm text-warn-text">
              ⚠ {l.before}
              {link(l.group)}
              {l.after}
            </p>
          ))}
      </div>
    </div>
  );
}
