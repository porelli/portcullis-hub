'use client';

/**
 * <CredFields provider fields draft onChange firstRef?> (was index.html's
 * credFields): one labelled password input per credential field of the
 * provider (GET /api/domains/providers describes them, never values), with
 * the placeholder "required" or "optional", then the write-only line.
 *
 * Controlled: the values live only in the calling sheet's state while
 * typed (lib/hub-settings/network/creds.ts), never here, in a cache or in
 * storage. NO_PASSWORD_STORE (on the inputs and on the sheets' forms) keeps
 * the browser and the common password managers from offering, generating
 * or saving them: autoComplete="off" (never "new-password", which invites
 * "Suggest strong password"), plus the 1Password, LastPass, Bitwarden and
 * Dashlane opt-outs. The inputs stay type="password": masking that every
 * engine and screen reader knows (-webkit-text-security is not in Firefox
 * and leaves the field announced as plain text).
 */
import * as React from 'react';
import { Lock } from 'lucide-react';
import type { DNSCredentialField } from '@portcullis/api';
import { Input, Label } from '@portcullis/ui';
import type { CredDraft } from '../../../lib/hub-settings/network/creds';

export const WRITE_ONLY =
  "Write-only: it goes to core's domains service (encrypted at rest), is cleared from this form at once and never shown again.";

/** Spread on every credential input and on the form that holds them. */
export const NO_PASSWORD_STORE = {
  autoComplete: 'off',
  'data-1p-ignore': '',
  'data-lpignore': 'true',
  'data-bwignore': '',
  'data-form-type': 'other',
} as const;

export interface CredFieldsProps {
  /** The provider id (the inputs' ids follow it, so a new provider gets new inputs). */
  provider: string;
  fields: DNSCredentialField[];
  draft: CredDraft;
  onChange: (key: string, value: string) => void;
  /** The first input (focused after a refusal and by the deep links). */
  firstRef?: React.Ref<HTMLInputElement>;
}

const valueOf = (draft: CredDraft, key: string): string =>
  Object.prototype.hasOwnProperty.call(draft, key) && typeof draft[key] === 'string' ? draft[key] : '';

export function CredFields({ provider, fields, draft, onChange, firstRef }: CredFieldsProps) {
  const ids = React.useId();
  return (
    <div className="space-y-3">
      {fields.map((f, i) => {
        const id = `${ids}-${provider}-${i}`;
        return (
          <div key={`${provider}:${f.key}`} className="space-y-1">
            <Label htmlFor={id}>{f.label}</Label>
            <Input
              id={id}
              ref={i === 0 ? firstRef : undefined}
              type="password"
              {...NO_PASSWORD_STORE}
              spellCheck={false}
              data-cred={f.key}
              required={f.required}
              placeholder={f.required ? 'required' : 'optional'}
              className="font-mono"
              value={valueOf(draft, f.key)}
              onChange={(e) => onChange(f.key, e.target.value)}
            />
          </div>
        );
      })}
      <p className="flex items-start gap-1.5 text-xs text-text-muted">
        <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{WRITE_ONLY}</span>
      </p>
    </div>
  );
}
