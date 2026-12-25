'use client';

/**
 * Server text as React nodes (Settings → Storage): <TextNodes> draws
 * planText's split (strings as text, `code` as <Mono>, *em* as <em>) and
 * <Warnings> a list of warnings, each its own line. Nothing here is markup.
 * Shared by <PlanView>, <OpOutcome> and <RecheckDialog>.
 */
import * as React from 'react';
import { AlertTriangle } from 'lucide-react';
import { Mono, cn } from '@portcullis/ui';
import { planText, type TextNode } from '../../../lib/hub-settings/storage/model';

const WRAP = '[overflow-wrap:anywhere]';

/** Text nodes as React nodes: strings as text, code as <Mono>, em as <em>. */
export function TextNodes({ nodes }: { nodes: readonly TextNode[] }) {
  return (
    <>
      {nodes.map((n, i) =>
        typeof n === 'string' ? (
          <React.Fragment key={i}>{n}</React.Fragment>
        ) : 'code' in n ? (
          <Mono key={i}>{n.code}</Mono>
        ) : (
          <em key={i}>{n.em}</em>
        )
      )}
    </>
  );
}

/** A list of warnings, each its own line with a word-free icon (the text says it). */
export function Warnings({ items }: { items?: readonly string[] | null }) {
  if (!items || !items.length) return null;
  return (
    <ul className="space-y-1 text-sm text-warn-text">
      {items.map((w, i) => (
        <li key={i} className={cn('flex items-start gap-1.5', WRAP)}>
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0">
            <TextNodes nodes={planText(w)} />
          </span>
        </li>
      ))}
    </ul>
  );
}
