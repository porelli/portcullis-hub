'use client';

/**
 * <JumpLinks items current?>: the row of links under a Settings tab to its
 * cards (mockup notes, choice 1; the mockups' `jump`). A click scrolls the
 * card to the top (scrollIntoView({block: 'start'})) without touching the
 * URL and marks its link aria-current="true"; while scrolling, an
 * IntersectionObserver keeps the mark on the first card at the top of the
 * view. Below md the row scrolls sideways inside itself (the page never
 * does: Review Focus 5).
 */
import * as React from 'react';
import { cn } from '@portcullis/ui';

export type JumpItem = { id: string; label: string };

export interface JumpLinksProps {
  items: readonly JumpItem[];
  /** The card marked at first (default: the first item). */
  current?: string;
}

export function JumpLinks({ items, current }: JumpLinksProps) {
  const [cur, setCur] = React.useState<string | undefined>(current ?? items[0]?.id);
  // A new `current` from the caller wins (adjusted while rendering).
  const [given, setGiven] = React.useState(current);
  if (current !== given) {
    setGiven(current);
    if (current !== undefined) setCur(current);
  }

  const ids = items.map((i) => i.id).join('\n');
  React.useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const order = ids.split('\n');
    const inView = new Set<string>();
    const obs = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const id = (e.target as Element).id;
          if (e.isIntersecting) inView.add(id);
          else inView.delete(id);
        }
        const top = order.find((id) => inView.has(id));
        if (top) setCur(top);
      },
      // The band at the top of the view: the card there is the current one.
      { rootMargin: '0px 0px -70% 0px' }
    );
    for (const id of order) {
      const el = document.getElementById(id);
      if (el) obs.observe(el);
    }
    return () => obs.disconnect();
  }, [ids]);

  const go = (id: string) => (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    document.getElementById(id)?.scrollIntoView({ block: 'start' });
    setCur(id);
  };

  return (
    <nav
      aria-label="On this page"
      className="jump flex min-w-0 max-w-full flex-nowrap gap-0.5 overflow-x-auto text-sm md:flex-wrap md:overflow-visible"
    >
      {items.map((i) => (
        <a
          key={i.id}
          href={`#${i.id}`}
          onClick={go(i.id)}
          aria-current={i.id === cur ? 'true' : undefined}
          style={{ minHeight: 'var(--pc-touch)' }}
          className={cn(
            'inline-flex shrink-0 items-center whitespace-nowrap rounded px-2 text-text-muted no-underline hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
            i.id === cur && 'bg-surface-2 text-text'
          )}
        >
          {i.label}
        </a>
      ))}
    </nav>
  );
}
