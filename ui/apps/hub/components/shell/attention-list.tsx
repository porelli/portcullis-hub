"use client";

/**
 * <AttentionList items>: what a sidebar (or tab) badge counts, on the page
 * it leads to (contract §11.7). The items are the badge's own (GET
 * /api/nav-counts, the same query), so the count and the rows can't
 * differ: one row per item (data-attention="<key>", data-tone), its title,
 * the time it is about, what to do and the link to where it is done.
 * Nothing to show: nothing rendered. Hub text is rendered as text only.
 *
 * - `context(item)`: words before the title (Settings: the tab's name).
 * - `hrefOf(item)`: the link to draw (null: none, e.g. it is this page).
 */
import * as React from "react";
import Link from "next/link";
import { AlertTriangle, ArrowRight, OctagonAlert } from "lucide-react";
import type { AttentionItem } from "@portcullis/api";
import { cn } from "@portcullis/ui";
import { useHubTime, useNow } from "../../lib/time/hub-time";

export interface AttentionListProps {
  items: readonly AttentionItem[] | undefined;
  /** The region's heading id hook (data-attention-list="<area>"). */
  area: string;
  context?: (it: AttentionItem) => string | undefined;
  hrefOf?: (it: AttentionItem) => string | null;
  className?: string;
}

const BOX: Record<string, string> = {
  danger: "border-danger/50 bg-danger/10",
  warn: "border-warn/60 bg-warn/10",
};
const TEXT: Record<string, string> = {
  danger: "text-danger-text",
  warn: "text-warn-text",
};

export function AttentionList(props: AttentionListProps) {
  if (!props.items || props.items.length === 0) return null;
  return <List {...props} items={props.items} />;
}

function List({
  items,
  area,
  context,
  hrefOf,
  className,
}: AttentionListProps & { items: readonly AttentionItem[] }) {
  const t = useHubTime();
  const now = useNow();
  const headId = React.useId();
  const n = items.length;
  return (
    <section
      aria-labelledby={headId}
      data-attention-list={area}
      className={cn("space-y-2", className)}
    >
      <h2 id={headId} className="text-sm font-semibold">
        {n === 1
          ? "1 thing needs your attention"
          : `${n} things need your attention`}
      </h2>
      <ul className="space-y-2">
        {items.map((it) => {
          const tone = it.tone === "danger" ? "danger" : "warn";
          const Icon = tone === "danger" ? OctagonAlert : AlertTriangle;
          const href = hrefOf ? hrefOf(it) : it.href || null;
          const ctx = context?.(it);
          return (
            <li
              key={it.key}
              data-attention={it.key}
              data-tone={tone}
              className={cn(
                "flex flex-wrap items-start gap-x-3 gap-y-2 rounded-md border p-3 text-sm",
                BOX[tone],
              )}
            >
              <Icon
                className={cn("mt-0.5 h-4 w-4 shrink-0", TEXT[tone])}
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1 space-y-1 break-words">
                <p className="font-medium" data-attention-title="">
                  {ctx && <span className="text-text-muted">{ctx} · </span>}
                  {it.title}
                  {it.at && (
                    <span
                      className="font-normal text-text-muted"
                      data-attention-at=""
                    >
                      {" "}
                      ({t.dateTime(it.at)}, {t.ago(it.at, now)})
                    </span>
                  )}
                </p>
                <p className="text-text-muted" data-attention-action="">
                  {it.action}
                </p>
              </div>
              {href && it.link && (
                <Link
                  href={href}
                  data-attention-link=""
                  className="inline-flex min-h-[var(--pc-touch)] shrink-0 basis-full items-center gap-1 self-center pl-7 font-medium sm:basis-auto sm:pl-0 text-accent underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                >
                  {it.link}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
