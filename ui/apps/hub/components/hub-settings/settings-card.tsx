'use client';

/**
 * <SettingsCard id title sub? tag? actions? footer? children>: one card of
 * a Settings tab (the mockups' `card`): a section labelled by its <h2>,
 * the sub line, the body and the footer (usually a <CardFooter>). id is
 * the jump-link target (<JumpLinks>' href="#<id>"). data-* props land on
 * the <section> (a sub-plan's hooks, e.g. data-signin-limits).
 */
import * as React from 'react';
import { hookProps } from './hook-props';

export interface SettingsCardProps {
  /** The card's id: the jump-link target. */
  id: string;
  title: React.ReactNode;
  /** The line under the title. */
  sub?: React.ReactNode;
  /** A small tag after the title (e.g. "experimental"). */
  tag?: React.ReactNode;
  /** Buttons in the card's header, right of the title. */
  actions?: React.ReactNode;
  /** The card's footer, usually a <CardFooter>. */
  footer?: React.ReactNode;
  children?: React.ReactNode;
  /** Hooks on the <section>: data-* attributes only. */
  [hook: `data-${string}`]: string;
}

export function SettingsCard({ id, title, sub, tag, actions, footer, children, ...rest }: SettingsCardProps) {
  const titleId = `${id}-title`;
  const { id: _ignored, ...hooks } = hookProps(rest);
  return (
    <section
      {...hooks}
      id={id}
      aria-labelledby={titleId}
      className="card min-w-0 scroll-mt-4 space-y-3 rounded-lg border border-border bg-surface p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 id={titleId} className="text-base font-semibold">
          {title}
          {tag ? (
            <>
              {' '}
              <span className="tag2 ml-1 rounded border border-border px-1.5 py-0.5 align-middle text-xs font-normal text-text-muted">
                {tag}
              </span>
            </>
          ) : null}
        </h2>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {sub ? <p className="sub text-sm text-text-muted">{sub}</p> : null}
      <div className="min-w-0">{children}</div>
      {footer}
    </section>
  );
}
