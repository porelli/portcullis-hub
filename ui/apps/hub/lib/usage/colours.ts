/**
 * Plan 5 Task 10 (Review Focus 3): app-stable colour slots for the Share
 * view's donuts. The page keeps `sticky` (app instance → slot 1…7) in a ref
 * for its life and calls assignSlots on every poll with all the donuts it
 * draws; slotClass gives each slice its colour class.
 *
 * Rules: in each donut a named app keeps its sticky slot if no other app of
 * that donut holds it; otherwise it takes the lowest free slot 1…7, which
 * becomes sticky if it had none (an app that lost a clash keeps its own
 * sticky slot for the next poll). Core is always cat-core; "more", "other"
 * and "free" are neutral (cat-more, cat-other, cat-free).
 *
 * The answer is one slot per app for the whole call, so an app has the same
 * colour in every donut of a poll. The slots handed out are all different,
 * so no colour repeats within a donut. One server's donuts name the same
 * seven apps at most (share.ts), so seven slots are always enough.
 */
import type { Donut, Slice } from './share';

export const SLOTS = 7;

/** Every named app slice's slot for this poll; `sticky` is updated in place. */
export function assignSlots(donuts: readonly Donut[], sticky: Map<string, number>): Map<string, number> {
  const out = new Map<string, number>();
  const taken = new Set<number>();
  for (const d of donuts) {
    const apps = d.slices.filter((s) => !!s.app).map((s) => s.app as string);
    // Pass 1: the apps that keep their sticky slot (first come, first kept),
    // before a newcomer can take it.
    for (const app of apps) {
      if (out.has(app)) continue;
      const s = sticky.get(app);
      if (s !== undefined && s >= 1 && s <= SLOTS && !taken.has(s)) {
        out.set(app, s);
        taken.add(s);
      }
    }
    // Pass 2: the rest take the lowest free slot.
    for (const app of apps) {
      if (out.has(app)) continue;
      let s = 1;
      while (s <= SLOTS && taken.has(s)) s++;
      // More than seven apps named across the donuts (not one server's
      // view): left to the slice's own class.
      if (s > SLOTS) continue;
      out.set(app, s);
      taken.add(s);
      if (!sticky.has(app)) sticky.set(app, s);
    }
  }
  return out;
}

/** A slice's colour class: an app's slot (cat-1…cat-7), else the slice's own (cat-core, cat-more, …). */
export function slotClass(slice: Slice, slots: ReadonlyMap<string, number>): string {
  const s = slice.app ? slots.get(slice.app) : undefined;
  return s !== undefined ? 'cat-' + s : slice.cls;
}
