'use client';

/**
 * Plan 5 Task 11: <ShareCard>, one donut with its legend (ported from
 * web/share.js cardHtml and legendHtml). A two-up wide card: the donut
 * and its centre figure beside the legend table, which is always shown
 * (every slice is a row: colour is never the only cue). A row is
 * data-share-row="<key>": the swatch, the name (an app's is a button that
 * opens its containers), Use and Share; the missing items follow, each
 * "<label> · not measured: <why>".
 *
 * A storage card adds each slice's hint under its name ("(up to <size>)"
 * for a lower bound, "Open Backups" on App backups), the server's reclaim
 * commands (copyable; the Hub runs none of them) and, at 97 % used or
 * more, "Nearly full" linked to the Doctor's finding for that disk.
 *
 * The tooltip (data-share-tipbox) shows the hovered or focused slice, else
 * the selected one; it is text only, placed by the slice's side.
 */
import * as React from 'react';
import Link from 'next/link';
import type { DiskView } from '@portcullis/api';
import { Mono } from '@portcullis/ui';
import { isHatched, slotClass } from '../../lib/usage/colours';
import { nm } from '../../lib/usage/donut';
import { RECLAIM_WORDS } from '../../lib/usage/format';
import type { Donut as DonutModel, Slice } from '../../lib/usage/share';
import { useDoctorReport } from '../../lib/doctor/queries';
import { doctorFindingHref } from '../../lib/doctor/model';
import { Donut, hintOf, shown, sidesOf } from './donut';

/** The Doctor's finding kind for a disk nearly full (internal/doctor KindDiskNearlyFull). */
export const DISK_FULL_KIND = 'disk_nearly_full';
/** From this share used a disk card says "Nearly full". */
export const NEARLY_FULL_PCT = 97;

export interface ShareCardProps {
  /** The card's title (also its data-share-card key: the selection's card). */
  title: string;
  donut: DonutModel;
  slots: ReadonlyMap<string, number>;
  /** The donut's app slices are in the tab order (the first card only). */
  tab?: boolean;
  /** The selected slice's key in this card. */
  selected?: string | null;
  /** A click on a slice or a row. */
  onSelect?: (slice: Slice) => void;
  /** An app's legend name: open its containers. */
  onDrill?: (app: string) => void;
  /** A disk card's disk (its "Nearly full" line). */
  disk?: DiskView;
}

function usedPct(disk: DiskView): number {
  if (!(disk.total_bytes > 0)) return 0;
  return (100 * Math.max(0, disk.total_bytes - disk.free_bytes)) / disk.total_bytes;
}

export function ShareCard({ title, donut, slots, tab = false, selected = null, onSelect, onDrill, disk }: ShareCardProps) {
  const [hot, setHot] = React.useState<string | null>(null);
  const rows = shown(donut);
  const tipKey = hot ?? selected;
  const tip = tipKey ? rows.find((r) => r.slice.key === tipKey) : undefined;
  const sides = React.useMemo(() => sidesOf(donut), [donut]);
  const full = !!disk && usedPct(disk) >= NEARLY_FULL_PCT;

  return (
    <figure className="share-card" data-share-card={title}>
      <figcaption className="share-title">{title}</figcaption>
      {donut.caption ? <p className="share-cap">{donut.caption}</p> : null}
      <div className="share-body">
        <div className="share-donut-wrap">
          <Donut donut={donut} slots={slots} label={title} selected={selected} onSelect={onSelect} onHot={setHot} tab={tab} />
          <div
            className={'share-tip share-tip-' + ((tip && sides.get(tip.slice.key)) || 'top')}
            data-share-tipbox
            hidden={!tip}
            aria-hidden="true"
          >
            <strong>{tip?.slice.label ?? ''}</strong>
            <span className="share-tip-sub">{tip?.sub ?? ''}</span>
            {tip?.slice.app && selected === tip.slice.key ? <span className="share-tip-again">Click again: its containers</span> : null}
          </div>
        </div>
        <div className="share-side">
          {donut.why ? <p className="share-cap share-why">{nm(donut.why)}</p> : null}
          {donut.note ? <p className="share-cap share-note">{donut.note}</p> : null}
          {rows.length || donut.missing.length ? (
            <table className="share-legend">
              <thead>
                <tr>
                  <th scope="col">Who</th>
                  <th scope="col" className="share-n">
                    Use
                  </th>
                  <th scope="col" className="share-n">
                    Share
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ slice: s, value, pct }) => {
                  const sel = selected === s.key;
                  const hint = hintOf(s);
                  return (
                    <tr
                      key={s.key}
                      data-share-row={s.key}
                      className={[hot === s.key ? 'share-hot' : '', sel ? 'share-sel' : ''].filter(Boolean).join(' ') || undefined}
                      aria-current={sel ? 'true' : undefined}
                      onClick={() => onSelect?.(s)}
                    >
                      <td>
                        <span
                          className={'share-swatch ' + slotClass(s, slots, donut) + (isHatched(s) ? ' share-hatched' : '')}
                          aria-hidden="true"
                        />
                        {s.app ? (
                          <button
                            type="button"
                            className="share-link"
                            data-share-app={s.app}
                            onClick={(e) => {
                              e.stopPropagation();
                              onDrill?.(s.app!);
                            }}
                          >
                            {s.label}
                          </button>
                        ) : (
                          s.label
                        )}
                        {hint || s.key === 'backups' ? (
                          <span className="share-hint">
                            {hint}
                            {s.key === 'backups' ? (
                              <>
                                {hint ? '. ' : null}
                                <Link className="share-hint-link" href="/backups/" onClick={(e) => e.stopPropagation()}>
                                  Open Backups
                                </Link>
                              </>
                            ) : null}
                          </span>
                        ) : null}
                      </td>
                      <td className="share-n">{value}</td>
                      <td className="share-n">{pct}</td>
                    </tr>
                  );
                })}
                {donut.missing.map((m, i) => (
                  <tr key={'nm:' + i} className="share-nm">
                    <td colSpan={3} data-share-why>
                      <span className="share-swatch share-none" aria-hidden="true" />
                      {m.label + ' · ' + nm(m.why)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </div>
      </div>
      {donut.reclaim?.length ? (
        <div className="share-reclaim" data-share-reclaim>
          <p className="share-reclaim-h">
            <strong>To free space, run on the host</strong> <span className="share-muted">(the Hub deletes none of this)</span>
          </p>
          {donut.reclaim.map((r) => (
            <div key={r.what + ':' + r.cmd} className="share-reclaim-item">
              <div className="share-cmd">
                <Mono>{r.cmd}</Mono>
                <CopyButton text={r.cmd} />
              </div>
              <p className="share-reclaim-d">{RECLAIM_WORDS[r.what] ?? ''}</p>
            </div>
          ))}
        </div>
      ) : null}
      {full && disk ? <NearlyFull disk={disk} /> : null}
    </figure>
  );
}

/** A command's copy button: the command to the clipboard, "Copied" for 2 s. */
function CopyButton({ text }: { text: string }) {
  const [done, setDone] = React.useState(false);
  React.useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 2000);
    return () => clearTimeout(t);
  }, [done]);
  return (
    // A plain button: the shared <Button> carries a style (its touch height), and this card has none.
    <button
      type="button"
      className="share-copy"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(
          () => setDone(true),
          () => undefined
        );
      }}
    >
      <span aria-hidden="true">{done ? 'Copied' : 'Copy'}</span>
      <span className="sr-only">{(done ? 'Copied ' : 'Copy ') + text}</span>
    </button>
  );
}

/** "Nearly full. Open the Doctor finding": linked when the Doctor's report has this disk's finding. */
function NearlyFull({ disk }: { disk: DiskView }) {
  const report = useDoctorReport();
  const f = disk.path ? (report.data?.findings ?? []).find((x) => x.kind === DISK_FULL_KIND && (x.paths ?? []).includes(disk.path!)) : undefined;
  return (
    <p className="share-full" data-share-full={report.isPending ? 'reading' : 'read'}>
      Nearly full.
      {f ? (
        <>
          {' '}
          <Link href={doctorFindingHref(f.fp)}>Open the Doctor finding</Link>
        </>
      ) : null}
    </p>
  );
}
