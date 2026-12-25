"use client";

/**
 * Settings → AI, the data hooks (contract §15.11–15.12).
 *
 * - useAISettings() (['ai','settings']) and useAIProviders()
 *   (['ai','providers']): read on mount and after each write, never on
 *   an interval.
 * - Every write ends, done or refused, with invalidateAI: ['ai'] and the
 *   Settings counts (ledger ruling R4).
 * - Every mutation has gcTime 0, and the secret writes also forget their
 *   variables as soon as they end (reset): a body holding a secret is
 *   never kept in the mutation cache or the hook's state.
 */
import * as React from "react";
import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import {
  api,
  unwrap,
  type AIProviderAdded,
  type AIProviderSaved,
  type AIProvidersResponse,
  type AISettingsUpdate,
  type AISettingsView,
  type ModelProviderInput,
  type ProviderSecretAnswer,
  type ProviderView,
} from "@portcullis/api";
import { invalidateSettingsCounts } from "../attention";

export const AI_KEY = ["ai"] as const;
export const AI_SETTINGS_KEY = ["ai", "settings"] as const;
export const AI_PROVIDERS_KEY = ["ai", "providers"] as const;

/** After every AI write: both reads and the Settings counts. */
export async function invalidateAI(qc: QueryClient): Promise<void> {
  await Promise.all([
    qc.invalidateQueries({ queryKey: AI_KEY }),
    invalidateSettingsCounts(qc),
  ]);
}

/** GET /api/ai/settings. */
export function useAISettings() {
  return useQuery({
    queryKey: AI_SETTINGS_KEY,
    queryFn: async () =>
      unwrap<AISettingsView>(await api.GET("/api/ai/settings", {})),
  });
}

/** GET /api/ai/providers: {providers, kinds}. */
export function useAIProviders() {
  return useQuery({
    queryKey: AI_PROVIDERS_KEY,
    queryFn: async () =>
      unwrap<AIProvidersResponse>(await api.GET("/api/ai/providers", {})),
  });
}

const putSettings = async (body: AISettingsUpdate) =>
  unwrap<AISettingsView>(await api.PUT("/api/ai/settings", { body }));

/** PUT /api/ai/settings with only what changed (settingsChanges' update). */
export function useSaveAISettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: putSettings,
    gcTime: 0,
    onSettled: () => invalidateAI(qc),
  });
}

/** The master switch: PUT /api/ai/settings {enabled}, nothing else. */
export function useSetMaster() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (enabled: boolean) => putSettings({ enabled }),
    gcTime: 0,
    onSettled: () => invalidateAI(qc),
  });
}

export interface SaveProviderVars {
  /** The provider being edited (PUT …/{name}); none: an add (POST). */
  name?: string;
  body: ModelProviderInput;
}

/** A definition saved: the provider as stored, and the AI pages restarted (an add restarts none). */
export interface ProviderSaved {
  provider: ProviderView;
  restarts: string[];
}

/** POST /api/ai/providers (201 {provider}) or PUT /api/ai/providers/{name} ({provider, restarts}). */
export function useSaveProvider() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      name,
      body,
    }: SaveProviderVars): Promise<ProviderSaved> => {
      if (name === undefined) {
        const r = await unwrap<AIProviderAdded>(
          await api.POST("/api/ai/providers", { body }),
        );
        return { provider: r.provider, restarts: [] };
      }
      const r = await unwrap<AIProviderSaved>(
        await api.PUT("/api/ai/providers/{name}", {
          params: { path: { name } },
          body,
        }),
      );
      return { provider: r.provider, restarts: r.restarts || [] };
    },
    gcTime: 0,
    onSettled: () => invalidateAI(qc),
  });
}

type SecretBody = { value: string } | { clear: true };

const putSecret = async (name: string, field: string, body: SecretBody) =>
  unwrap<ProviderSecretAnswer>(
    await api.PUT("/api/ai/providers/{name}/secrets/{field}", {
      params: { path: { name, field } },
      body,
    }),
  );

/**
 * mutateAsync and mutate that reset the mutation once it ends: its
 * variables (a secret) leave the hook's state, and with gcTime 0 the
 * mutation leaves the cache.
 */
function useForgetful<V, D>(m: {
  mutateAsync: (v: V) => Promise<D>;
  reset: () => void;
}) {
  const { mutateAsync, reset } = m;
  const run = React.useCallback(
    async (v: V): Promise<D> => {
      try {
        return await mutateAsync(v);
      } finally {
        reset();
      }
    },
    [mutateAsync, reset],
  );
  const fire = React.useCallback(
    (v: V) => void run(v).catch(() => undefined),
    [run],
  );
  return { run, fire };
}

export interface SetSecretVars {
  name: string;
  field: string;
  value: string;
}

/** PUT /api/ai/providers/{name}/secrets/{field} {value}: {set, updated_at?, restarts}, never the value. */
export function useSetSecret() {
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: ({ name, field, value }: SetSecretVars) =>
      putSecret(name, field, { value }),
    gcTime: 0,
    onSettled: () => invalidateAI(qc),
  });
  const { run, fire } = useForgetful(m);
  return { ...m, mutateAsync: run, mutate: fire };
}

/** PUT /api/ai/providers/{name}/secrets/{field} {clear: true}. */
export function useClearSecret() {
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: ({ name, field }: { name: string; field: string }) =>
      putSecret(name, field, { clear: true }),
    gcTime: 0,
    onSettled: () => invalidateAI(qc),
  });
  const { run, fire } = useForgetful(m);
  return { ...m, mutateAsync: run, mutate: fire };
}

/** DELETE /api/ai/providers/{name}: 204; 409 in_use (ApiError kind in_use, by the instances) while an AI page selects it. */
export function useDeleteProvider() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (name: string) =>
      unwrap<void>(
        await api.DELETE("/api/ai/providers/{name}", {
          params: { path: { name } },
        }),
      ),
    gcTime: 0,
    onSettled: () => invalidateAI(qc),
  });
}
