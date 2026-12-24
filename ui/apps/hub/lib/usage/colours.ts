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
 *
 * Plan 5 Task 11 (ruling R15): the same call also gives each donut's disk
 * categories (App backups, Shared between apps, …) that donut's free slots
 * after its apps (categorySlots); slotClass(slice, slots, donut) reads them.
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
export function assignSlots(donuts: readonly Donut[], sticky: Map<string, number>): SlotMap {
  const out = new SlotMap();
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
  // Pass 3 (ruling R15): each donut's disk categories.
  const global = new Set(out.values());
  for (const d of donuts) {
    const m = categorySlots(d, out, global);
    if (m) out.cats.set(d, m);
  }
  return out;
}

/** The disk categories, in the order they take a donut's free slots (ruling R15). */
export const CATEGORY_ORDER = ['disk-backups', 'disk-shared', 'disk-folders', 'disk-images', 'disk-core-images', 'disk-other-images'] as const;
/** Unused images: App images' slot, hatched. */
export const HATCHED_CLS = 'disk-unused-images';
/** The slot App images prefers when it is free. */
export const IMAGES_SLOT = 6;

/**
 * The app slots (app instance → 1…7, the Map) plus, per donut, its disk
 * categories' classes (slice key → cat-N or cat-more).
 */
export class SlotMap extends Map<string, number> {
  readonly cats = new WeakMap<Donut, Map<string, string>>();
}

/**
 * One donut's disk categories (ruling R15): after the named apps, App
 * backups, Shared between apps, Shared folders, App images, Core images and
 * Other containers' images take the donut's free slots in that order (the
 * lowest first; a slot an app holds in another donut of the call only when
 * no other is free). App images prefers cat-6 only when no named app holds
 * cat-6 in ANY donut of the call (the global slots, ruling R17); otherwise
 * it takes the next free slot by the normal rule, in its turn. Unused
 * images is App images' slot, hatched. No free slot: cat-more. A slot is free when
 * no app slice of the donut holds it, nor a slice painted cat-N itself (a
 * drill donut's containers).
 */
function categorySlots(d: Donut, apps: ReadonlyMap<string, number>, global: ReadonlySet<number>): Map<string, string> | null {
  const cats = d.slices.filter((s) => !s.app && s.cls.startsWith('disk-'));
  if (!cats.length) return null;
  const used = new Set<number>();
  for (const s of d.slices) {
    if (s.app) {
      const n = apps.get(s.app);
      if (n !== undefined) used.add(n);
      continue;
    }
    const m = /^cat-([1-7])$/.exec(s.cls);
    if (m) used.add(Number(m[1]));
  }
  const take = (): string => {
    let pick = 0;
    for (let n = 1; n <= SLOTS && !pick; n++) if (!used.has(n) && !global.has(n)) pick = n;
    for (let n = 1; n <= SLOTS && !pick; n++) if (!used.has(n)) pick = n;
    if (!pick) return 'cat-more';
    used.add(pick);
    return 'cat-' + pick;
  };
  const out = new Map<string, string>();
  let images: string | undefined;
  if (cats.some((s) => s.cls === 'disk-images' || s.cls === HATCHED_CLS) && !used.has(IMAGES_SLOT) && !global.has(IMAGES_SLOT)) {
    images = 'cat-' + IMAGES_SLOT;
    used.add(IMAGES_SLOT);
  }
  for (const cls of CATEGORY_ORDER) {
    const these = cats.filter((s) => s.cls === cls);
    if (!these.length) continue;
    let c: string;
    if (cls === 'disk-images') c = images ??= take();
    else c = take();
    for (const s of these) out.set(s.key, c);
  }
  for (const s of cats) if (s.cls === HATCHED_CLS) out.set(s.key, (images ??= take()));
  // A category this list doesn't know: neutral.
  for (const s of cats) if (!out.has(s.key)) out.set(s.key, 'cat-more');
  return out;
}

/**
 * A slice's colour class: an app's slot (cat-1…cat-7); an app without one
 * (past seven named apps) is neutral, cat-more. A disk category (disk-*)
 * with its donut: that donut's slot for it (cat-N or cat-more); without
 * the donut it keeps its own class. Any other slice keeps its own
 * (cat-core, cat-other, cat-free, a container's cat-N).
 */
export function slotClass(slice: Slice, slots: ReadonlyMap<string, number>, donut?: Donut): string {
  if (!slice.app) {
    if (donut && slice.cls.startsWith('disk-')) {
      return (slots instanceof SlotMap ? slots.cats.get(donut)?.get(slice.key) : undefined) ?? 'cat-more';
    }
    return slice.cls;
  }
  const s = slots.get(slice.app);
  return s !== undefined ? 'cat-' + s : 'cat-more';
}

/** The slice is drawn hatched (Unused images, over App images' slot). */
export function isHatched(slice: Slice): boolean {
  return slice.cls === HATCHED_CLS;
}
