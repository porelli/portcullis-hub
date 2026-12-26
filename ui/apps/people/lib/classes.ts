/** Shared class strings of the people app's org and setup pages. */

/** A card (the mockup's .card). */
export const CARD = 'min-w-0 rounded-lg border border-border bg-surface p-4';

/** A native select, 44 px tall. */
export const SELECT =
  'min-w-0 rounded border border-border bg-surface px-3 text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50';

/** A textarea like Input. */
export const TEXTAREA =
  'w-full min-w-0 rounded border border-border bg-surface px-3 py-2 text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50';

/** The 44 px touch target, as a style. */
export const TOUCH = { minHeight: 'var(--pc-touch)' } as const;
