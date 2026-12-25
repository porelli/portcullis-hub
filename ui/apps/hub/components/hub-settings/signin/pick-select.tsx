'use client';

/**
 * <PickSelect value options onPick …>: a template pick that applies on
 * change (the default and the core pages), through useGuarded() in the
 * caller's onPick. While onPick runs the select shows the picked value and
 * is aria-busy (a second change waits for it); once it settles the select
 * shows `value` again, i.e. what the view holds: the new pick once
 * applied, the old one after a Cancel or a refusal (the view is read
 * again). Read-only while impersonating (READ_ONLY_REASON under it).
 *
 * Also templateChoice(t): "<name> · <score>", the option words.
 */
import * as React from 'react';
import type { SignInTemplateView } from '@portcullis/api';
import { READ_ONLY_REASON, useCanWrite } from '@portcullis/ui';
import { scoreText } from '../../../lib/hub-settings/signin/model';
import { hookProps, type HookProps } from '../hook-props';

export function templateChoice(t: Pick<SignInTemplateView, 'name' | 'score'>): string {
  return t.name + ' · ' + scoreText(t.score);
}

export type PickSelectProps = {
  value: string;
  options: readonly (readonly [string, string])[];
  onPick: (value: string) => Promise<unknown>;
  id?: string;
  'aria-label'?: string;
  'aria-describedby'?: string;
} & HookProps;

export function PickSelect({
  value,
  options,
  onPick,
  id,
  'aria-label': ariaLabel,
  'aria-describedby': describedBy,
  ...rest
}: PickSelectProps) {
  const canWrite = useCanWrite();
  const [pending, setPending] = React.useState<string | null>(null);
  const live = React.useRef(true);
  React.useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const roId = React.useId();
  const { id: _hookId, ...hooks } = hookProps(rest);
  const described = [describedBy, canWrite ? '' : roId].filter(Boolean).join(' ') || undefined;
  return (
    <div className="min-w-0">
      <select
        {...hooks}
        id={id}
        aria-label={ariaLabel}
        aria-describedby={described}
        aria-busy={pending !== null ? true : undefined}
        value={pending ?? value}
        disabled={!canWrite}
        onChange={(e) => {
          if (pending !== null) return;
          const v = e.target.value;
          if (v === value) return;
          setPending(v);
          void onPick(v).finally(() => {
            if (live.current) setPending(null);
          });
        }}
        className="w-full max-w-[420px] rounded border border-border bg-surface px-2 text-sm aria-busy:cursor-wait aria-busy:opacity-60"
        style={{ minHeight: 'var(--pc-touch)' }}
      >
        {options.map(([v, label]) => (
          <option key={v} value={v}>
            {label}
          </option>
        ))}
      </select>
      {!canWrite ? (
        <p id={roId} className="mt-1 text-xs text-text-muted">
          {READ_ONLY_REASON}
        </p>
      ) : null}
    </div>
  );
}
