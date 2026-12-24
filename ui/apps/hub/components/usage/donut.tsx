'use client';

/**
 * Plan 5 Task 11: <Donut>, the Share view's ring (ported from
 * web/donut.js svg()). Stroked arcs from lib/usage/donut.ts' layout, one
 * <path class="share-slice cat-<n>"> per drawn slice: the colours are
 * classes (styles.css), never a style attribute, and there is no <title>
 * (the card's tooltip replaces it). Every server value is a text node or
 * an attribute value.
 *
 * Each path carries data-share-key, -tip (its name), -sub (its figure as
 * the legend shows it, "1.2 GiB · 30 %", and its hint) and -side (the
 * ring's side it sits on: the tooltip opens there). An app's slice is a
 * button (Enter and Space act as a click), in the tab order only on the
 * first donut (tab); the others are role="img". Unused images is hatched:
 * an SVG <pattern> in its slot's colour.
 */
import * as React from 'react';
import { isHatched, slotClass } from '../../lib/usage/colours';
import { layout, nm, num, shares } from '../../lib/usage/donut';
import { fmtBytes, fmtCores, fmtRate, ge } from '../../lib/usage/format';
import type { Donut as DonutModel, Slice, Unit } from '../../lib/usage/share';

export const DONUT_SIZE = 160;
export const DONUT_HOLE = 0.62;

const isNum = (v: unknown): v is number => typeof v === 'number' && isFinite(v);

/** A figure in the donut's unit ("2.50 CPU", "1.2 GiB", "3.0 KiB/s"). */
export function fmtVal(v: number | null | undefined, unit: Unit): string {
  if (unit === 'cores') return fmtCores(v).text;
  if (unit === 'bps') return fmtRate(v).text;
  return fmtBytes(v).text;
}

/** A slice's figure; a lower bound (it has an upTo) reads "≥ …". */
export function sliceValue(s: Slice, unit: Unit): string {
  const text = fmtVal(s.value, unit);
  return ge(isNum(s.upTo), { text, nm: false }).text;
}

/** A slice's explanation with its upper bound ('' none). */
export function hintOf(s: Slice): string {
  if (!s.hint) return '';
  return s.hint + (isNum(s.upTo) ? ' (up to ' + fmtBytes(s.upTo).text + ')' : '');
}

export interface Shown {
  slice: Slice;
  /** Its legend Use column. */
  value: string;
  /** Its legend Share column (largest remainder: the column sums to 100 %). */
  pct: string;
  /** Its figure as the tooltip shows it: "1.2 GiB · 30 % — <hint>". */
  sub: string;
}

/** Each slice with its figures as the legend and the tooltip show them. */
export function shown(d: DonutModel): Shown[] {
  const pcts = shares(
    d.slices.map((s) => s.value),
    d.total
  );
  return d.slices.map((slice, i) => {
    const value = sliceValue(slice, d.unit);
    const pct = pcts[i] ?? '';
    const hint = hintOf(slice);
    return { slice, value, pct, sub: value + (pct ? ' · ' + pct : '') + (hint ? ' — ' + hint : '') };
  });
}

/** The centre: "26 % used" when the donut has a Free slice, else the used figure ("15.7 MiB/s"); '' with nothing to show. */
export function centreOf(d: DonutModel): string {
  if (d.why || !(isNum(d.total) && d.total > 0)) return '';
  const used = d.slices.filter((s) => s.key !== 'free').reduce((a, s) => a + s.value, 0);
  if (d.slices.some((s) => s.key === 'free')) return ((100 * used) / d.total).toFixed(0) + ' % used';
  return fmtVal(used, d.unit);
}

/** Each drawn slice's side of the ring (the card's tooltip opens there). */
export function sidesOf(d: DonutModel): Map<string, string> {
  const lay = layout(d.slices, { size: DONUT_SIZE, hole: DONUT_HOLE, total: d.total });
  return new Map(lay.paths.map((p) => [p.key, p.side]));
}

/** The tooltip's aria-label words: "<name>: <sub>". */
export const tipOf = (label: string, sub: string) => (sub ? label + ': ' + sub : label);

export interface DonutProps {
  donut: DonutModel;
  /** assignSlots' answer for every donut drawn (the app slots and this donut's categories). */
  slots: ReadonlyMap<string, number>;
  /** The card's title: the SVG is "<label> donut". */
  label: string;
  /** The selected slice's key: the others dim. */
  selected?: string | null;
  /** A click, Enter or Space on a slice. */
  onSelect?: (slice: Slice) => void;
  /** Hover or focus on a slice (null: it left). */
  onHot?: (key: string | null) => void;
  /** The app slices are in the tab order (the first donut only). */
  tab?: boolean;
}

/** Splits "26 % used" into the figure and its last word, "15.7 MiB/s" into "15.7" and "MiB/s". */
function centreLines(c: string): [string, string] {
  const i = c.lastIndexOf(' ');
  return i > 0 ? [c.slice(0, i), c.slice(i + 1)] : [c, ''];
}

/** jsdom and old engines may not know :focus-visible. */
function focusVisible(el: Element): boolean {
  try {
    return el.matches(':focus-visible');
  } catch {
    return false;
  }
}

export function Donut({ donut, slots, label, selected = null, onSelect, onHot, tab = false }: DonutProps) {
  const rawId = React.useId();
  const hatchId = 'share-hatch-' + rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  const lay = layout(donut.slices, { size: DONUT_SIZE, hole: DONUT_HOLE, total: donut.total });
  const c = num(lay.c);
  const view = '0 0 ' + num(lay.size) + ' ' + num(lay.size);
  const track = (
    <circle className="share-track" cx={c} cy={c} r={num(lay.r)} strokeWidth={num(lay.thick)} />
  );
  if (!lay.paths.length) {
    const word = donut.why ? 'not measured' : 'nothing measured';
    const name = label + ' donut' + (donut.why ? ': ' + nm(donut.why) : '');
    return (
      <svg className="share-donut" viewBox={view} width={num(lay.size)} height={num(lay.size)} role="group" aria-label={name}>
        {track}
        <text className="share-center share-center-nm" x={c} y={c} textAnchor="middle" dominantBaseline="middle">
          {word}
        </text>
      </svg>
    );
  }
  const byKey = new Map(shown(donut).map((s) => [s.slice.key, s]));
  const hatched = donut.slices.find((s) => isHatched(s));
  const hatchCls = hatched ? slotClass(hatched, slots, donut) : '';
  const hasSel = !!selected && lay.paths.some((p) => p.key === selected);
  const [big, small] = centreLines(centreOf(donut));
  const act = (s: Slice) => onSelect?.(s);
  return (
    <svg
      className={'share-donut' + (hasSel ? ' share-has-sel' : '')}
      viewBox={view}
      width={num(lay.size)}
      height={num(lay.size)}
      role="group"
      aria-label={label + ' donut'}
    >
      {hatched ? (
        <defs>
          <pattern id={hatchId} patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)">
            <rect className={'share-hatch-line ' + hatchCls} x="0" y="0" width="2.5" height="6" />
          </pattern>
        </defs>
      ) : null}
      {track}
      {lay.paths.map((p) => {
        const sh = byKey.get(p.key);
        if (!sh) return null;
        const s = sh.slice;
        const hatch = isHatched(s);
        const className =
          'share-slice ' + slotClass(s, slots, donut) + (hatch ? ' share-hatched' : '') + (selected === s.key ? ' share-sel' : '');
        const tip = tipOf(s.label, sh.sub);
        const common = {
          className,
          d: p.d,
          strokeWidth: num(lay.thick),
          stroke: hatch ? `url(#${hatchId})` : undefined,
          'data-share-key': s.key,
          'data-share-tip': s.label,
          'data-share-sub': sh.sub,
          'data-share-side': p.side,
          onMouseEnter: () => onHot?.(s.key),
          onMouseLeave: (e: React.MouseEvent<SVGPathElement>) => {
            // Kept for keyboard focus (WebKit focuses a clicked slice too).
            const el = e.currentTarget;
            if (!(document.activeElement === el && focusVisible(el))) onHot?.(null);
          },
          onFocus: () => onHot?.(s.key),
          onBlur: () => onHot?.(null),
          onClick: () => act(s),
        };
        if (s.app) {
          return (
            <path
              key={s.key}
              {...common}
              data-share-app={s.app}
              role="button"
              tabIndex={tab ? 0 : -1}
              aria-label={tip + ', select it; again: open its containers'}
              onKeyDown={(e) => {
                // A slice (an SVG path) isn't a button: Enter and Space act on it.
                if (e.key !== 'Enter' && e.key !== ' ') return;
                e.preventDefault();
                act(s);
              }}
            />
          );
        }
        return <path key={s.key} {...common} role="img" aria-label={tip} />;
      })}
      {big ? (
        <text className="share-center" x={c} y={c} textAnchor="middle" aria-hidden="true">
          <tspan className="share-center-big" x={c} dy="-0.1em">
            {big}
          </tspan>
          {small ? ' ' : null}
          {small ? (
            <tspan className="share-center-small" x={c} dy="1.4em">
              {small}
            </tspan>
          ) : null}
        </text>
      ) : null}
    </svg>
  );
}
