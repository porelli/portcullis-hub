'use client';

/**
 * <JumpLinks>: the mockup's jump strip, in-page links to a long page's
 * sections (the person page; 9e's Sign-in page). It scrolls sideways on
 * phones, never the page.
 */
import * as React from 'react';

export interface JumpLink {
  /** The section's id (without #). */
  id: string;
  label: string;
}

export function JumpLinks({ items }: { items: readonly JumpLink[] }) {
  if (!items.length) return null;
  return (
    <nav aria-label="On this page" className="jump9 -mx-1 min-w-0 max-w-full overflow-x-auto">
      <ul className="flex w-max gap-1 px-1">
        {items.map((it) => (
          <li key={it.id}>
            <a
              href={`#${it.id}`}
              className="inline-flex items-center whitespace-nowrap rounded-full border border-border px-3 text-sm text-text-muted hover:bg-surface-2 hover:text-text"
              style={{ minHeight: 'var(--pc-touch)' }}
            >
              {it.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
