'use client';

/**
 * useProviderSubmit(): the provider sheet's save, the old index.html
 * submitProvider step for step. submit(form, {kind, name?, onDefinition?,
 * onSecret?}) resolves an outcome the sheet shows; the outcome never holds
 * a secret.
 *
 * 1. Each typed secret ([data-ai-secret]) is read into a local array and
 *    every secret input is emptied at once.
 * 2. The ticked clears ([data-ai-secret-clear]); a field both typed and
 *    cleared counts as typed.
 * 3. providerBody(readProviderForm(form)). Errors: the array is dropped,
 *    outcome invalid (the errors at their fields, "Type the secrets
 *    again."). Nothing is sent.
 * 4. POST (add) or PUT (edit) the definition (never a secret field). A
 *    refusal: the array is dropped, outcome refused ("Nothing was saved;
 *    type the secrets again." when the form has secret inputs). After an
 *    add, onDefinition(provider): the sheet switches to edit.
 * 5. Each secret on its own PUT …/secrets/{field} {value}, in turn, then
 *    each clear {clear: true}, collecting restarts and failures; a secret
 *    or clear that works calls onSecret(field, {set, updated_at}) (its
 *    status in place).
 * 6. The array is dropped, then the providers (and the counts) are read
 *    again.
 * 7. Failures: outcome partial (the sheet stays open).
 * 8. Otherwise outcome saved (the sheet closes with the toast).
 *
 * The secret values live only in that local array and the in-flight
 * request: never in React state, the TanStack cache (useSetSecret forgets
 * its variables when a call ends, gcTime 0), the URL, logs or storage.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ProviderKindView, ProviderView, SecretView } from '@portcullis/api';
import { providerBody } from '../../../lib/hub-settings/ai/provider-body';
import { invalidateAI, useClearSecret, useSaveProvider, useSetSecret } from '../../../lib/hub-settings/ai/queries';
import { shownRefusal, type Refusal } from '../../../lib/hub-settings/refusal';
import { loadErrorWords } from '../../../lib/hub-settings/signin/model';
import { readProviderForm } from './kind-fields';

export const TYPE_AGAIN = 'Type the secrets again.';
export const NOTHING_SAVED = 'Nothing was saved; type the secrets again.';

export type SubmitOutcome =
  | { kind: 'invalid'; errors: Record<string, string>; hint: boolean }
  | { kind: 'refused'; refusal: Refusal | null; hint: boolean }
  | { kind: 'partial'; name: string; restarts: string[]; failures: string[] }
  | { kind: 'saved'; name: string; restarts: string[] }
  | { kind: 'skipped' };

export interface SubmitOptions {
  kind: ProviderKindView;
  /** The provider being edited; none: an add. */
  name?: string;
  /** An add's definition was saved: the sheet becomes its edit. */
  onDefinition?: (p: ProviderView) => void;
  /** A secret saved or cleared: its status as answered (never a value). */
  onSecret?: (field: string, sv: SecretView) => void;
}

/** Every secret input under root emptied (close, Esc, Cancel, pagehide, a kind change). */
export function emptySecrets(root: ParentNode | null | undefined): void {
  root?.querySelectorAll<HTMLInputElement>('input[data-ai-secret]').forEach((i) => {
    i.value = '';
  });
}

/** Step 1: the typed secrets, every secret input emptied at once. */
function takeSecrets(form: HTMLFormElement): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  form.querySelectorAll<HTMLInputElement>('input[data-ai-secret]').forEach((i) => {
    const f = i.dataset.aiSecret;
    if (f && i.value) out.push([f, i.value]);
    i.value = '';
  });
  return out;
}

/** "secret <f>: <status> <message>." */
const failureText = (field: string, err: unknown) =>
  `secret ${field}: ${loadErrorWords(err instanceof Error ? err : new Error(String(err)))}.`;

export function useProviderSubmit() {
  const qc = useQueryClient();
  const { mutateAsync: saveDefinition } = useSaveProvider();
  const { mutateAsync: setSecret } = useSetSecret();
  const { mutateAsync: clearSecret } = useClearSecret();
  const [busy, setBusy] = React.useState(false);
  const running = React.useRef(false);

  const submit = React.useCallback(
    async (form: HTMLFormElement, opts: SubmitOptions): Promise<SubmitOutcome> => {
      // 1. Read, then empty at once (also on a second click while one runs).
      const secrets = takeSecrets(form);
      if (running.current) {
        secrets.length = 0;
        return { kind: 'skipped' };
      }
      // 2. The clears; typed wins.
      const clears = [...form.querySelectorAll<HTMLInputElement>('input[data-ai-secret-clear]:checked')]
        .map((c) => c.dataset.aiSecretClear || '')
        .filter((f) => f && !secrets.some(([s]) => s === f));
      const hint = !!form.querySelector('input[data-ai-secret]');
      // 3. The definition's body.
      const { body, errors } = providerBody(readProviderForm(form, opts.kind), opts.kind);
      if (!body) {
        secrets.length = 0;
        return { kind: 'invalid', errors, hint };
      }
      running.current = true;
      setBusy(true);
      try {
        const name = opts.name ?? body.name;
        const restarted = new Set<string>();
        const note = (r?: { restarts?: string[] }) => (r?.restarts || []).forEach((i) => restarted.add(i));
        // 4. The definition.
        let saved: Awaited<ReturnType<typeof saveDefinition>>;
        try {
          saved = await saveDefinition({ name: opts.name, body });
        } catch (err) {
          secrets.length = 0;
          return { kind: 'refused', refusal: shownRefusal(err), hint };
        }
        // Outside the try: only the request's own refusal means "Nothing was saved".
        note(saved);
        if (opts.name === undefined) opts.onDefinition?.(saved.provider);
        // 5. Each secret, then each clear.
        const failures: string[] = [];
        for (const [field, value] of secrets) {
          try {
            const v = await setSecret({ name, field, value });
            note(v);
            opts.onSecret?.(field, { set: v.set, updated_at: v.updated_at });
          } catch (err) {
            failures.push(failureText(field, err));
          }
        }
        // 6. Dropped as soon as the secrets are sent.
        secrets.length = 0;
        for (const field of clears) {
          try {
            const v = await clearSecret({ name, field });
            note(v);
            opts.onSecret?.(field, { set: v.set, updated_at: v.updated_at });
          } catch (err) {
            failures.push(failureText(field, err));
          }
        }
        await invalidateAI(qc);
        const restarts = [...restarted].sort();
        // 7. / 8.
        if (failures.length) return { kind: 'partial', name, restarts, failures };
        return { kind: 'saved', name, restarts };
      } finally {
        secrets.length = 0;
        running.current = false;
        setBusy(false);
      }
    },
    [qc, saveDefinition, setSecret, clearSecret]
  );

  return { submit, busy };
}

/** " Restarting: a, b." or "". */
export const restartWords = (restarts: readonly string[]) => (restarts.length ? ` Restarting: ${restarts.join(', ')}.` : '');
