/**
 * Plan 5 Task 10 (Review Focus 3): app-stable colour slots for the Share
 * view's donuts. The page keeps `sticky` (app instance → slot 1…7) in a ref
 * for its life and calls assignSlots on every poll with all the donuts it
 * draws; slotClass gives each slice its colour class.
 *
 * Rules: a named app keeps its sticky slot if no other named app holds it;
 * otherwise it takes the lowest free slot 1…7, which becomes sticky if it
 * had none (an app that lost a clash keeps its own sticky slot for the next
 * poll). Core is always cat-core; "more", "other" and "free" are neutral
 * (cat-more, cat-other, cat-free).
 *
 * The answer is one slot per app for the whole call, so an app has the same
 * colour in every donut of a poll. The slots handed out are all different,
 * so no colour repeats within a donut.
 *
 * The limit: seven named apps. One server's donuts name the same seven apps
 * at most (share.ts), so seven slots are always enough. If more than seven
 * distinct named apps arrive (donuts of several servers in one call), the
 * extras get no slot and slotClass paints them neutral (cat-more): never a
 * repeated slot.
 */
import type { Donut, Slice } from './share';

export const SLOTS = 7;

/**
 * Every named app slice's slot for this poll; `sticky` is updated in place.
 *
 * Pass 1 runs over the named apps of ALL the donuts first: each keeps its
 * sticky slot (first met, first kept on a clash). So a newcomer can never
 * take the slot of an app that is still named, even when that app is
 * missing from the first donut (its CPU not measured, say).
 *
 * Pass 2 gives the newcomers (and clash losers) the lowest free slots, in
 * memory order (largest first) when the memory donut (metric 'mem') is
 * among the donuts; an app the memory donut lacks, or every app when there
 * is no memory donut, follows the order the apps are first met in the
 * donuts (a stable sort). On a cold start the app with the most memory
 * therefore gets cat-1.
 */
export function assignSlots(donuts: readonly Donut[], sticky: Map<string, number>): Map<string, number> {
  const out = new Map<string, number>();
  const taken = new Set<number>();
  // The named apps, in the order first met across the donuts.
  const apps: string[] = [];
  const seen = new Set<string>();
  for (const d of donuts) {
    for (const s of d.slices) {
      if (!s.app || seen.has(s.app)) continue;
      seen.add(s.app);
      apps.push(s.app);
    }
  }
  // Pass 1: every named app that can keep its sticky slot keeps it.
  for (const app of apps) {
    const s = sticky.get(app);
    if (s !== undefined && s >= 1 && s <= SLOTS && !taken.has(s)) {
      out.set(app, s);
      taken.add(s);
    }
  }
  // Pass 2: the rest, in memory order when the memory donut is here.
  const mem = new Map<string, number>();
  for (const s of donuts.find((d) => d.metric === 'mem')?.slices ?? []) if (s.app) mem.set(s.app, s.value);
  const rest = apps.filter((app) => !out.has(app));
  const rank = (app: string) => mem.get(app) ?? -1;
  if (mem.size) rest.sort((a, b) => rank(b) - rank(a));
  for (const app of rest) {
    let s = 1;
    while (s <= SLOTS && taken.has(s)) s++;
    if (s > SLOTS) continue; // past seven named apps: neutral (slotClass)
    out.set(app, s);
    taken.add(s);
    if (!sticky.has(app)) sticky.set(app, s);
  }
  return out;
}

/**
 * A slice's colour class: an app's slot (cat-1…cat-7); an app without one
 * (past seven named apps) is neutral, cat-more; any other slice keeps its
 * own (cat-core, cat-other, cat-free, disk-*, a container's cat-N).
 */
export function slotClass(slice: Slice, slots: ReadonlyMap<string, number>): string {
  if (!slice.app) return slice.cls;
  const s = slots.get(slice.app);
  return s !== undefined ? 'cat-' + s : 'cat-more';
}
