'use client';

/**
 * <SecretField field label note? optional? status disabled? locked? flash?> (was
 * index.html aiKindFieldsHtml's secret rows): one write-only provider
 * secret in the provider sheet.
 *
 * - The label: "<label> <Mono field>", then " (optional: <note>)" for an
 *   optional one, " (<note>)" for a required one with a note.
 * - <input type="password" id="ai-sec-<f>" data-ai-secret="<f>"
 *   autocomplete="new-password" spellcheck="false">. It is uncontrolled and
 *   never gets a value from data: useProviderSubmit reads it once, on
 *   submit, and empties it at once; the sheet empties it on close, Esc,
 *   Cancel and pagehide. No React state, no onChange.
 * - data-ai-secret-status="<f>": secretStatus ("set · updated <date>" or
 *   "not set"), never a value (the API has none to give).
 * - When it is set, the checkbox "Clear it" (data-ai-secret-clear="<f>").
 *   While impersonating it is off with READ_ONLY_REASON (disabled); while
 *   a save runs both are off (locked), so nothing is typed that it drops.
 * - flash: the deep link's highlight (a ring, no motion).
 */
import * as React from 'react';
import type { SecretView } from '@portcullis/api';
import { Input, Label, Mono, READ_ONLY_REASON, cn } from '@portcullis/ui';
import { secretStatus } from '../../../lib/hub-settings/ai/model';
import { useHubTime } from '../../../lib/time/hub-time';

export interface SecretFieldProps {
  field: string;
  label: string;
  /** The API's note ("Ollama needs none"). */
  note?: string;
  /** Not required by the kind: "(optional…)". */
  optional?: boolean;
  status?: SecretView | null;
  /** While impersonating: the input and Clear it are off. */
  disabled?: boolean;
  /** While a save runs: the input and Clear it are off, no reason shown. */
  locked?: boolean;
  /** The deep link's highlight. */
  flash?: boolean;
}

export function secretLabelTail(optional: boolean | undefined, note: string | undefined): string {
  if (optional) return note ? ` (optional: ${note})` : ' (optional)';
  return note ? ` (${note})` : '';
}

export function SecretField({ field, label, note, optional, status, disabled, locked, flash }: SecretFieldProps) {
  const off = !!disabled || !!locked;
  const { date } = useHubTime();
  const id = `ai-sec-${field}`;
  const statusId = `${id}-status`;
  const set = !!status?.set;
  return (
    <div
      data-ai-secret-row={field}
      data-ai-flash={flash ? '' : undefined}
      className={cn('space-y-1 rounded-md', flash && 'outline outline-2 outline-offset-4 outline-focus')}
    >
      <Label htmlFor={id} className="[overflow-wrap:anywhere]">
        {label} <Mono className="text-xs">{field}</Mono>
        {secretLabelTail(optional, note)}
      </Label>
      <Input
        type="password"
        id={id}
        // No name: a secret is never part of a native form submission.
        data-ai-secret={field}
        autoComplete="new-password"
        spellCheck={false}
        className="font-mono"
        disabled={off}
        aria-describedby={statusId}
      />
      <div className="flex flex-wrap items-center gap-x-3 text-xs text-text-muted">
        <span id={statusId} data-ai-secret-status={field}>
          {secretStatus(status, date)}
        </span>
        {set ? (
          <label
            className="inline-flex items-center gap-2 text-sm text-text"
            style={{ minHeight: 'var(--pc-touch)' }}
            title={disabled ? READ_ONLY_REASON : undefined}
          >
            <input type="checkbox" data-ai-secret-clear={field} disabled={off} className="h-4 w-4" />
            Clear it
          </label>
        ) : null}
      </div>
    </div>
  );
}
