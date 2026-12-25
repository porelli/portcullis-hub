'use client';

/**
 * What the Add a domain and Replace token sheets share (Plan 7b Task 6,
 * Review Focus 1): the credential draft and the provider select.
 *
 * useCredDraft(fields): the typed values, in this component's state only.
 * take() reads them (creds.ts' takeCreds: the spec's keys, empty ones
 * dropped) and empties every input synchronously (flushSync) before it
 * returns, so the inputs are '' before the caller sends the request;
 * clear() empties them (Cancel, a closed sheet); `pagehide` clears them
 * too. Nothing is copied to a cache, storage, the URL or a log.
 */
import * as React from 'react';
import { flushSync } from 'react-dom';
import type { DNSCredentialField, DNSProvider } from '@portcullis/api';
import { Label, cn } from '@portcullis/ui';
import { takeCreds, type CredDraft } from '../../../lib/hub-settings/network/creds';

/** "<label> is required." / "<a>, <b> are required." (the Hub's own words for one). */
export function requiredWords(labels: string[]): string {
  return `${labels.join(', ')} ${labels.length === 1 ? 'is' : 'are'} required.`;
}

/** A copy of d with key set to value (an own property even for a key like __proto__). */
function withValue(d: CredDraft, key: string, value: string): CredDraft {
  const out: CredDraft = {};
  for (const k of Object.keys(d)) Object.defineProperty(out, k, { value: d[k], enumerable: true, writable: true, configurable: true });
  Object.defineProperty(out, key, { value, enumerable: true, writable: true, configurable: true });
  return out;
}

export function useCredDraft(fields: DNSCredentialField[]) {
  const [draft, setDraft] = React.useState<CredDraft>({});
  const fieldsRef = React.useRef(fields);
  React.useEffect(() => {
    fieldsRef.current = fields;
  }, [fields]);

  const clear = React.useCallback(() => setDraft((d) => takeCreds(d, fieldsRef.current).cleared), []);

  React.useEffect(() => {
    window.addEventListener('pagehide', clear);
    return () => window.removeEventListener('pagehide', clear);
  }, [clear]);

  const set = React.useCallback((key: string, value: string) => setDraft((d) => withValue(d, key, value)), []);

  /** The request's credentials; every input is '' when this returns. */
  const take = (): Record<string, string> => {
    const { credentials, cleared } = takeCreds(draft, fields);
    flushSync(() => setDraft(cleared));
    return credentials;
  };

  /** A new provider: a new, empty draft. */
  const reset = React.useCallback(() => setDraft({}), []);

  return { draft, set, take, clear, reset };
}

export function ProviderSelect({
  id,
  providers,
  value,
  onChange,
  describedBy,
}: {
  id: string;
  providers: DNSProvider[];
  value: string;
  onChange: (id: string) => void;
  describedBy?: string;
}) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>DNS provider</Label>
      <select
        id={id}
        value={value}
        aria-describedby={describedBy}
        onChange={(e) => onChange(e.target.value)}
        className={cn(
          'flex w-full rounded border border-border bg-surface px-3 py-2 text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus'
        )}
        style={{ minHeight: 'var(--pc-touch)' }}
      >
        {providers.map((p) => (
          <option key={p.id} value={p.id}>
            {p.label}
          </option>
        ))}
      </select>
    </div>
  );
}

/** The sheets' side and size: a right sheet at md and up, full screen below. */
export const sheetClass = (wide: boolean) =>
  cn('flex flex-col gap-4 overflow-y-auto', wide ? 'w-full! sm:max-w-[560px]!' : 'h-dvh max-h-dvh');
