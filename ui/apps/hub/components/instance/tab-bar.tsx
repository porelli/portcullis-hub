'use client';

/**
 * <TabBar id tabs active>: the instance page's tab strip (the old
 * data-ptab buttons), one link per tab (`?id=<id>&tab=<k>`), so a tab is a
 * URL and the leave guard sees the switch. On the phone it scrolls
 * sideways with a fade at the right edge, and the active tab scrolls into
 * view. <TabPanel> is the active tab's body (data-ipane).
 */
import * as React from 'react';
import Link from 'next/link';
import { cn } from '@portcullis/ui';
import { TAB_LABELS, type TabKey } from '../../lib/instance/tabs';
import { instanceHref } from '../../lib/updates/format';

const tabId = (k: TabKey) => 'ptab-' + k;
const paneId = (k: TabKey) => 'ipane-' + k;

export function TabBar({ id, tabs, active }: { id: string; tabs: readonly TabKey[]; active: TabKey }) {
  const activeRef = React.useRef<HTMLAnchorElement>(null);
  React.useEffect(() => {
    // jsdom has no scrollIntoView.
    activeRef.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [active]);
  return (
    <div className="relative border-b border-border" data-tab-strip="">
      <div role="tablist" aria-label="Instance sections" className="flex overflow-x-auto" data-tab-scroll="">
        {tabs.map((k) => {
          const on = k === active;
          return (
            <Link
              key={k}
              ref={on ? activeRef : undefined}
              id={tabId(k)}
              href={instanceHref(id, k)}
              role="tab"
              aria-selected={on}
              aria-controls={on ? paneId(k) : undefined}
              aria-current={on ? 'page' : undefined}
              data-ptab={k}
              className={cn(
                'inline-flex shrink-0 items-center whitespace-nowrap border-b-2 px-3 text-sm font-medium',
                on ? 'border-accent text-text' : 'border-transparent text-text-muted hover:text-text'
              )}
              style={{ minHeight: 'var(--pc-touch)' }}
            >
              {TAB_LABELS[k]}
            </Link>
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

export function TabPanel({ tab, children }: { tab: TabKey; children: React.ReactNode }) {
  return (
    <div role="tabpanel" id={paneId(tab)} aria-labelledby={tabId(tab)} data-ipane={tab} className="pt-4">
      {children}
    </div>
  );
}
