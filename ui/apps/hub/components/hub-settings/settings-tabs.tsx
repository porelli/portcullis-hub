'use client';

/**
 * <SettingsTabs current onPick>: the Settings page's eight tabs (the old
 * data-settings-tab buttons, web/index.html:1011–1018, web/settingsnav.js),
 * in SECTIONS order.
 *
 * - `role="tablist"` "Settings sections"; each tab a `<button role="tab">`
 *   with `id="settings-tab-<id>"`, `data-settings-tab`, `aria-controls`
 *   (its frame, `settings-<id>`), `aria-selected` and a roving tabIndex.
 * - Its lucide icon (aria-hidden), its label and, when tabBadge gives one,
 *   `<span data-settings-count="<id>" data-tone>`: the count (aria-hidden)
 *   and its words (sr-only), amber or red; never a title alone.
 * - ArrowRight / ArrowLeft wrap, Home / End jump: each moves the focus and
 *   picks. Any other key passes untouched.
 * - A pick asks the leave guard first (useLeaveAsk: "Leave <name>?" while
 *   a card is dirty). Leave, or nothing dirty: the URL is replaced with
 *   sectionHref(id) (never a push; other parameters dropped) and onPick(id)
 *   runs. Stay: nothing moves, and the focus goes back to the shown tab.
 * - Below md the strip scrolls sideways inside itself (scroll-snap, a fade
 *   at the right edge), and the shown tab is scrolled into view.
 */
import * as React from 'react';
import { cn } from '@portcullis/ui';
import { tabBadge } from '../../lib/hub-settings/attention';
import { SECTIONS, sectionHref, type SectionId } from '../../lib/hub-settings/sections';
import { useNavCounts } from '../../lib/nav/queries';
import { useLeaveAsk } from '../instance/leave-guard';

const IDS: readonly SectionId[] = SECTIONS.map(([id]) => id);

/** A badge's words: the Hub's reasons, else a plain count. */
const wordsOf = (count: number, label: string) => label || (count === 1 ? '1 needs attention' : `${count} need attention`);

export function SettingsTabs({ current, onPick }: { current: SectionId; onPick: (id: SectionId) => void }) {
  const counts = useNavCounts().data;
  const ask = useLeaveAsk();
  const refs = React.useRef(new Map<SectionId, HTMLButtonElement>());

  React.useEffect(() => {
    // jsdom has no scrollIntoView.
    refs.current.get(current)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [current]);

  const pick = async (id: SectionId) => {
    if (id === current) return;
    if (!(await ask())) {
      refs.current.get(current)?.focus();
      return;
    }
    window.history.replaceState(window.history.state, '', sectionHref(id));
    onPick(id);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const from = IDS.indexOf((e.target as HTMLElement).getAttribute('data-settings-tab') as SectionId);
    if (from < 0) return;
    const n = IDS.length;
    let to: number;
    switch (e.key) {
      case 'ArrowRight':
        to = (from + 1) % n;
        break;
      case 'ArrowLeft':
        to = (from - 1 + n) % n;
        break;
      case 'Home':
        to = 0;
        break;
      case 'End':
        to = n - 1;
        break;
      default:
        return;
    }
    e.preventDefault();
    const id = IDS[to]!;
    refs.current.get(id)?.focus();
    void pick(id);
  };

  return (
    <div className="relative border-b border-border" data-settings-strip="">
      <div
        role="tablist"
        aria-label="Settings sections"
        onKeyDown={onKeyDown}
        // relative: the counts' sr-only words (position: absolute) stay
        // inside the scrolling strip; against the outer wrapper a far
        // tab's words would widen the page at 390 px (Task 6's e2e).
        className="relative flex snap-x overflow-x-auto [scrollbar-width:none]"
      >
        {SECTIONS.map(([id, label, Icon]) => {
          const on = id === current;
          const badge = tabBadge(counts, id);
          return (
            <button
              key={id}
              ref={(el) => {
                if (el) refs.current.set(id, el);
                else refs.current.delete(id);
              }}
              type="button"
              role="tab"
              id={`settings-tab-${id}`}
              data-settings-tab={id}
              aria-controls={`settings-${id}`}
              aria-selected={on}
              tabIndex={on ? 0 : -1}
              onClick={() => void pick(id)}
              className={cn(
                '-mb-px inline-flex min-h-[var(--pc-touch)] shrink-0 snap-start items-center gap-2 whitespace-nowrap border-b-2 px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
                on ? 'border-accent text-text' : 'border-transparent text-text-muted hover:text-text'
              )}
            >
              <Icon className="h-4 w-4" aria-hidden={true} />
              {label}
              {badge ? (
                <>
                  {' '}
                  <span
                    data-settings-count={id}
                    data-tone={badge.tone}
                    className={cn(
                      'rounded-full px-1.5 text-xs font-medium tabular-nums',
                      badge.tone === 'danger' ? 'bg-danger/20 text-danger-text' : 'bg-warn/20 text-warn-text'
                    )}
                  >
                    <span aria-hidden="true">{badge.count}</span>
                    <span className="sr-only">{wordsOf(badge.count, badge.label)}</span>
                  </span>
                </>
              ) : null}
            </button>
          );
        })}
        {/* Room at the end so the last tab clears the fade. */}
        <span className="w-6 shrink-0 md:hidden" aria-hidden="true" />
      </div>
      <span
        aria-hidden="true"
        data-tab-fade=""
        className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-linear-to-l from-bg to-transparent md:hidden"
      />
    </div>
  );
}
