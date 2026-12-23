'use client';

/**
 * <HostEditor rows domains value onChange existing>: the hostname inputs
 * (#inst-hosts-editor; the old hostRows): one row per host router, a
 * <label for="host-<router>"> and an <input id="host-<router>"
 * data-host-router="<router>">. An immutable router shows 🔒 and its note;
 * once the instance exists it is read-only (data-immutable="1").
 *
 * Controlled and generic: the Overview's Addresses card and the setup form
 * (3d) hold the value. describedBy ties every input to the parent's result
 * (a refusal) too.
 */
import * as React from 'react';
import { Input, cn } from '@portcullis/ui';
import type { HostDomain, HostRow } from '../../lib/instance/hosts';

export interface HostEditorProps {
  rows: HostRow[];
  domains: HostDomain[];
  value: Record<string, string>;
  onChange: (value: Record<string, string>) => void;
  /** The instance exists: immutable routers are read-only. */
  existing: boolean;
  /** The box's id (the old #inst-hosts-editor). */
  id?: string;
  describedBy?: string;
  className?: string;
  /**
   * The setup form's rows (3d; the old setup form's #setup-sub-<router>):
   * each input holds the subdomain only (value: router → subdomain), with
   * ".<domain>" after it (data-setup-domain-name).
   */
  sub?: { domain: string };
  /** A refusal concerns these hostnames (aria-invalid). */
  invalid?: boolean;
}

export function HostEditor({
  rows,
  domains,
  value,
  onChange,
  existing,
  id = 'inst-hosts-editor',
  describedBy,
  className,
  sub,
  invalid,
}: HostEditorProps) {
  const noteBase = React.useId();
  const main = domains.find((d) => d.main);
  return (
    <div id={id} className={cn('flex flex-col gap-3', className)}>
      {rows.map((r) => {
        const fixed = r.immutable && existing;
        const noteId = noteBase + '-' + r.router;
        const described = [r.note ? noteId : '', describedBy || ''].filter(Boolean).join(' ') || undefined;
        const inputId = (sub ? 'setup-sub-' : 'host-') + r.router;
        const input = (
          <Input
            type="text"
            id={inputId}
            data-host-router={sub ? undefined : r.router}
            data-setup-sub={sub ? r.router : undefined}
            data-immutable={fixed ? '1' : undefined}
            readOnly={fixed}
            value={value[r.router] ?? ''}
            spellCheck={false}
            autoComplete="off"
            placeholder={sub ? r.subdomain : (r.subdomain || r.router) + '.' + (main ? main.name : '<domain>')}
            aria-describedby={described}
            aria-invalid={invalid || undefined}
            className={cn('min-w-0 font-mono', fixed && 'bg-surface-2 text-text-muted')}
            onChange={(e) => {
              if (fixed) return;
              onChange({ ...value, [r.router]: e.target.value });
            }}
          />
        );
        return (
          <div key={r.router} className="grid gap-1 sm:grid-cols-[8rem_minmax(0,1fr)] sm:items-center sm:gap-x-3">
            <label htmlFor={inputId} className="font-mono text-sm text-text-muted">
              {r.router}
              {r.immutable && <span aria-hidden="true">{' 🔒'}</span>}
            </label>
            {sub ? (
              <span className="flex min-w-0 items-center gap-1">
                {input}
                <span data-setup-domain-name="" className="shrink-0 font-mono text-sm text-text-muted">
                  {'.' + sub.domain}
                </span>
              </span>
            ) : (
              input
            )}
            {r.note && (
              <small id={noteId} className="text-xs text-text-muted sm:col-start-2">
                {r.note}
              </small>
            )}
          </div>
        );
      })}
    </div>
  );
}
