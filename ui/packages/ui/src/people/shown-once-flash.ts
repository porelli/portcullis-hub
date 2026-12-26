/**
 * A shown-once secret carried across one client navigation: 9a's Create
 * puts the new person's setup link, 9b's person page takes it and shows it
 * at the top (<ShownOnceSecret>).
 *
 * Module memory only: never storage, the URL, history state or the
 * TanStack cache. take() deletes the entry; every entry is dropped on
 * pagehide and SHOWN_ONCE_FLASH_MS after it was put.
 */

export type ShownOnceBox = {
  title: string;
  value: string;
  meta: string;
  notes?: string[];
};

export const SHOWN_ONCE_FLASH_MS = 60_000;

const entries = new Map<
  string,
  { box: ShownOnceBox; timer: ReturnType<typeof setTimeout> }
>();
let listening = false;

function dropAll(): void {
  for (const e of entries.values()) clearTimeout(e.timer);
  entries.clear();
}

/** Keep box for user until it is taken, the page hides, or 60 s pass (a second put replaces it). */
export function putShownOnce(user: string, box: ShownOnceBox): void {
  if (typeof window !== "undefined" && !listening) {
    window.addEventListener("pagehide", dropAll);
    listening = true;
  }
  const old = entries.get(user);
  if (old) clearTimeout(old.timer);
  const timer = setTimeout(() => {
    if (entries.get(user)?.timer === timer) entries.delete(user);
  }, SHOWN_ONCE_FLASH_MS);
  entries.set(user, { box, timer });
}

/** The box put for user, once: the entry is gone afterwards. */
export function takeShownOnce(user: string): ShownOnceBox | undefined {
  const e = entries.get(user);
  if (!e) return undefined;
  clearTimeout(e.timer);
  entries.delete(user);
  return e.box;
}
