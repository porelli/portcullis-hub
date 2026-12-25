'use client';

/**
 * <KindFields kind provider? errors? readOnly? locked? statuses? flashField?> (was
 * index.html aiKindFieldsHtml): the provider sheet's fields for one kind,
 * all from the API's kind view (an unknown-to-the-UI kind renders the same
 * way). The sheet keys it by kind, so a kind change draws it again.
 *
 * - data-ai-kind-fields wraps it. Each non-secret field (a litellm
 *   provider's base_url excepted: the Hub's, shown in the instance hint,
 *   never sent) is #ai-prov-<name> with data-ai-field="<name>", its
 *   label " (optional)" when not required, its error under it:
 *   - input instance: the select #ai-prov-instance, "— pick an installed
 *     LiteLLM —" plus fieldOptions (the provider's own instance too), and
 *     the hint "The Hub fills in its API URL: <base_url> (never typed
 *     here). The key is a virtual key you create in LiteLLM with the
 *     models and budget you want.";
 *   - input deployments: the textarea #ai-prov-deployments;
 *   - anything else: a text input (url: placeholder "https://…").
 * - Models #ai-prov-models (data-ai-models), and with kind.fetch the
 *   checkbox "Also fetch the model list from the provider" (data-ai-fetch).
 * - Credentials #ai-prov-cred (data-ai-cred), the two old options.
 * - Secrets (when the kind has any): the write-only note, then one
 *   <SecretField> per secret field.
 *
 * Every input is uncontrolled (defaultValue from providerFormOf): the
 * sheet reads the form once, on submit (readProviderForm).
 */
import * as React from 'react';
import type { ProviderFieldSpec, ProviderKindView, ProviderView, SecretView } from '@portcullis/api';
import { Input, Label, Mono, cn } from '@portcullis/ui';
import { fieldOptions, providerFormOf, type ProviderForm } from '../../../lib/hub-settings/ai/provider-body';
import { SecretField } from './secret-field';

export const SECRETS_NOTE =
  'Write-only: typed here, stored on the Hub, never shown again. Leave a field empty to keep it.';
export const INSTANCE_PICK = '— pick an installed LiteLLM —';
export const FETCH_LABEL = 'Also fetch the model list from the provider';
export const CRED_ADMIN = 'The secrets below (shared by everyone who can open the AI page)';
export const CRED_PER_PERSON = 'Each person enters their own key on the AI page';

const CONTROL =
  'flex w-full rounded border border-border bg-surface px-3 py-2 text-sm text-text placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50';
const TOUCH = { minHeight: 'var(--pc-touch)' } as const;

/** The fields drawn as inputs: not secret, and not a litellm base_url. */
export function inputFields(kind: ProviderKindView): ProviderFieldSpec[] {
  return kind.fields.filter((f) => !f.secret && !(kind.kind === 'litellm' && f.name === 'base_url'));
}

export const secretFields = (kind: ProviderKindView): ProviderFieldSpec[] => kind.fields.filter((f) => f.secret);

/** The sheet's form, read from the DOM once, on submit (the secrets are not part of it). */
export function readProviderForm(form: HTMLFormElement, kind: ProviderKindView): ProviderForm {
  const val = (sel: string) => form.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(sel)?.value ?? '';
  const fields: Record<string, string> = {};
  for (const spec of inputFields(kind)) {
    const el = form.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
      `[data-ai-field="${spec.name.replace(/["\\]/g, '\\$&')}"]`
    );
    if (el) fields[spec.name] = el.value;
  }
  return {
    name: val('#ai-prov-name'),
    label: val('#ai-prov-label'),
    kind: kind.kind,
    fields,
    models: val('[data-ai-models]'),
    fetch: !!form.querySelector<HTMLInputElement>('[data-ai-fetch]')?.checked,
    credentials: val('[data-ai-cred]') === 'per_person' ? 'per_person' : 'admin',
  };
}

function FieldErr({ id, msg }: { id: string; msg?: string }) {
  if (!msg) return null;
  return (
    <p id={id} role="alert" className="text-sm text-danger-text [overflow-wrap:anywhere]">
      {msg}
    </p>
  );
}

const describedBy = (...ids: Array<string | undefined | false>) => ids.filter(Boolean).join(' ') || undefined;

function OneField({
  spec,
  value,
  provider,
  error,
}: {
  spec: ProviderFieldSpec;
  value: string;
  provider?: ProviderView;
  error?: string;
}) {
  const isInstance = spec.input === 'instance';
  const isDeployments = spec.input === 'deployments' || spec.name === 'deployments';
  const id = isInstance ? 'ai-prov-instance' : isDeployments ? 'ai-prov-deployments' : `ai-prov-${spec.name}`;
  const errId = `${id}-err`;
  const hintId = `${id}-hint`;
  const label = spec.label + (spec.required ? '' : ' (optional)');
  const common = {
    id,
    'data-ai-field': spec.name,
    defaultValue: value,
    'aria-invalid': error ? true : undefined,
  };
  let control: React.ReactNode;
  let hint: React.ReactNode = null;
  if (isInstance) {
    control = (
      <select {...common} className={CONTROL} style={TOUCH} aria-describedby={describedBy(hintId, error && errId)}>
        <option value="">{INSTANCE_PICK}</option>
        {fieldOptions(spec, provider).map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    );
    hint = (
      <p id={hintId} className="text-xs text-text-muted [overflow-wrap:anywhere]">
        The Hub fills in its API URL
        {provider?.base_url ? (
          <>
            : <Mono className="text-xs">{provider.base_url}</Mono>
          </>
        ) : null}{' '}
        (never typed here). The key is a virtual key you create in LiteLLM with the models and budget you want.
      </p>
    );
  } else if (isDeployments) {
    control = (
      <textarea
        {...common}
        rows={3}
        spellCheck={false}
        className={cn(CONTROL, 'font-mono')}
        aria-describedby={describedBy(error && errId)}
      />
    );
  } else {
    control = (
      <Input
        {...common}
        type="text"
        spellCheck={false}
        placeholder={spec.input === 'url' ? 'https://…' : undefined}
        aria-describedby={describedBy(spec.note && hintId, error && errId)}
      />
    );
    if (spec.note)
      hint = (
        <p id={hintId} className="text-xs text-text-muted">
          {spec.note}
        </p>
      );
  }
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      {control}
      {hint}
      <FieldErr id={errId} msg={error} />
    </div>
  );
}

export interface KindFieldsProps {
  kind: ProviderKindView;
  /** The provider being edited (its kind is kind). */
  provider?: ProviderView;
  /** providerBody's errors, by field name. */
  errors?: Record<string, string>;
  /** While impersonating: the secret inputs and Clear it are off. */
  readOnly?: boolean;
  /** While a save runs: the secret inputs and Clear it are off (no reason shown). */
  locked?: boolean;
  /** Each secret's status as last answered (a secret saved in place), over the provider's. */
  statuses?: Record<string, SecretView>;
  /** The deep link's field: flashed. */
  flashField?: string;
}

export function KindFields({ kind, provider, errors = {}, readOnly, locked, statuses = {}, flashField }: KindFieldsProps) {
  const p = provider && provider.kind === kind.kind ? provider : undefined;
  const form = providerFormOf(p, [kind]);
  const secrets = secretFields(kind);
  return (
    <div data-ai-kind-fields="" className="space-y-4">
      {inputFields(kind).map((spec) => (
        <OneField key={spec.name} spec={spec} value={form.fields[spec.name] ?? ''} provider={p} error={errors[spec.name]} />
      ))}
      <div className="space-y-1">
        <Label htmlFor="ai-prov-models">Models (one per line)</Label>
        <textarea
          id="ai-prov-models"
          data-ai-models=""
          rows={3}
          spellCheck={false}
          className={cn(CONTROL, 'font-mono')}
          defaultValue={form.models}
        />
        {kind.fetch ? (
          <label className="flex items-center gap-2 text-sm" style={TOUCH}>
            <input type="checkbox" data-ai-fetch="" defaultChecked={form.fetch} className="h-4 w-4" />
            {FETCH_LABEL}
          </label>
        ) : null}
      </div>
      <div className="space-y-1">
        <Label htmlFor="ai-prov-cred">Credentials</Label>
        <select id="ai-prov-cred" data-ai-cred="" className={CONTROL} style={TOUCH} defaultValue={form.credentials}>
          <option value="admin">{CRED_ADMIN}</option>
          <option value="per_person">{CRED_PER_PERSON}</option>
        </select>
      </div>
      {secrets.length ? (
        <section aria-labelledby="ai-prov-secrets-title" className="space-y-3 border-t border-border pt-3">
          <h3 id="ai-prov-secrets-title" className="text-sm font-semibold">
            Secrets
          </h3>
          <p className="text-xs text-text-muted">{SECRETS_NOTE}</p>
          {secrets.map((s) => (
            <SecretField
              key={s.name}
              field={s.name}
              label={s.label}
              note={s.note}
              optional={!s.required}
              status={statuses[s.name] ?? p?.secrets?.[s.name]}
              disabled={readOnly}
              locked={locked}
              flash={flashField === s.name}
            />
          ))}
        </section>
      ) : null}
    </div>
  );
}
