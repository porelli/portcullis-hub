/**
 * Plan 7e Task 3: Settings → AI's data hooks. The two reads never poll;
 * every write ends (worked or refused) with invalidateAI: ['ai'] and the
 * Settings counts. A secret's body is never kept in the mutation cache.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import * as React from "react";
import { act, cleanup, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { json, mockApi } from "../../../packages/ui/test/session-fixture";
import {
  AI_PROVIDERS_KEY,
  AI_SETTINGS_KEY,
  invalidateAI,
  useAIProviders,
  useAISettings,
  useClearSecret,
  useDeleteProvider,
  useSaveAISettings,
  useSaveProvider,
  useSetMaster,
  useSetSecret,
} from "../lib/hub-settings/ai/queries";

let client: QueryClient;
const wrapper = ({ children }: { children: React.ReactNode }) =>
  React.createElement(QueryClientProvider, { client }, children);

beforeEach(() => {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  vi.useFakeTimers({
    toFake: [
      "setTimeout",
      "clearTimeout",
      "setInterval",
      "clearInterval",
      "Date",
    ],
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const tick = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

const SETTINGS = { enabled: true, gate_present: true };
const PROVIDER = {
  name: "ollama",
  label: "Ollama",
  kind: "openai_compatible",
  models: { fetch: false },
  credentials: "admin",
  secrets: {},
  used_by: [],
};

describe("ai queries", () => {
  it("nothing polls", async () => {
    let settingsReads = 0;
    let providerReads = 0;
    mockApi({
      "GET /api/ai/settings": () => {
        settingsReads++;
        return json(SETTINGS);
      },
      "GET /api/ai/providers": () => {
        providerReads++;
        return json({ providers: [PROVIDER], kinds: [] });
      },
    });
    const { result } = renderHook(
      () => ({ s: useAISettings(), p: useAIProviders() }),
      { wrapper },
    );
    await tick(0);
    await tick(0);
    expect(result.current.s.data).toEqual(SETTINGS);
    expect(result.current.p.data?.providers).toHaveLength(1);
    expect(client.getQueryData(AI_SETTINGS_KEY)).toEqual(SETTINGS);
    expect(client.getQueryData(AI_PROVIDERS_KEY)).toBeDefined();
    await tick(60_000);
    expect(settingsReads).toBe(1);
    expect(providerReads).toBe(1);
  });

  it("a write invalidates ai and nav counts", async () => {
    const bodies: Record<string, unknown[]> = {};
    const note = (k: string) => async (r: Request) => {
      (bodies[k] ||= []).push(r.method === "DELETE" ? null : await r.json());
    };
    mockApi({
      "PUT /api/ai/settings": async (r) => (
        await note("settings")(r),
        json(SETTINGS)
      ),
      "POST /api/ai/providers": async (r) => (
        await note("add")(r),
        json({ provider: PROVIDER }, 201)
      ),
      "PUT /api/ai/providers/ollama": async (r) => (
        await note("edit")(r),
        json({ provider: PROVIDER, restarts: ["librechat"] })
      ),
      "PUT /api/ai/providers/ollama/secrets/key": async (r) => (
        await note("secret")(r),
        json({
          set: true,
          updated_at: "2026-12-25T10:00:00Z",
          restarts: ["librechat"],
        })
      ),
      "DELETE /api/ai/providers/ollama": async (r) => (
        await note("delete")(r),
        new Response(null, { status: 204 })
      ),
      "DELETE /api/ai/providers/used": () =>
        new Response(JSON.stringify({ error: "in use" }), {
          status: 409,
          headers: {
            "Content-Type": "application/json",
            "X-Portcullis-Error-Kind": "in_use",
            "X-Portcullis-Error-By": "instance:librechat",
          },
        }),
    });
    const { result } = renderHook(
      () => ({
        save: useSaveAISettings(),
        master: useSetMaster(),
        prov: useSaveProvider(),
        set: useSetSecret(),
        clear: useClearSecret(),
        del: useDeleteProvider(),
      }),
      { wrapper },
    );
    const spy = vi.spyOn(client, "invalidateQueries");
    const keys = () => spy.mock.calls.map(([f]) => JSON.stringify(f?.queryKey));
    const run = async <T>(f: () => Promise<T>): Promise<T> => {
      spy.mockClear();
      let out!: T;
      await act(async () => {
        out = await f();
      });
      expect(keys()).toEqual(
        expect.arrayContaining(['["ai"]', '["nav-counts"]']),
      );
      return out;
    };

    await run(() =>
      result.current.save.mutateAsync({
        clients: { claude_code: { admin: true } },
      }),
    );
    await run(() => result.current.master.mutateAsync(false));
    const added = await run(() =>
      result.current.prov.mutateAsync({
        body: { name: "ollama", label: "Ollama", kind: "openai_compatible" },
      }),
    );
    expect(added).toEqual({ provider: PROVIDER, restarts: [] });
    const saved = await run(() =>
      result.current.prov.mutateAsync({
        name: "ollama",
        body: { name: "ollama", label: "Ollama", kind: "openai_compatible" },
      }),
    );
    expect(saved.restarts).toEqual(["librechat"]);
    const sv = await run(() =>
      result.current.set.mutateAsync({
        name: "ollama",
        field: "key",
        value: "sk-typed",
      }),
    );
    expect(sv).toEqual({
      set: true,
      updated_at: "2026-12-25T10:00:00Z",
      restarts: ["librechat"],
    });
    await run(() =>
      result.current.clear.mutateAsync({ name: "ollama", field: "key" }),
    );
    await run(() => result.current.del.mutateAsync("ollama"));
    // A refusal still ends with the invalidation.
    spy.mockClear();
    let err: unknown;
    await act(async () => {
      await result.current.del.mutateAsync("used").catch((e) => (err = e));
    });
    expect(err).toMatchObject({ status: 409, kind: "in_use" });
    expect(keys()).toEqual(
      expect.arrayContaining(['["ai"]', '["nav-counts"]']),
    );

    expect(bodies).toEqual({
      settings: [
        { clients: { claude_code: { admin: true } } },
        { enabled: false },
      ],
      add: [{ name: "ollama", label: "Ollama", kind: "openai_compatible" }],
      edit: [{ name: "ollama", label: "Ollama", kind: "openai_compatible" }],
      secret: [{ value: "sk-typed" }, { clear: true }],
      delete: [null],
    });
  });

  it("a secret's body is not kept once its PUT ends", async () => {
    mockApi({
      "PUT /api/ai/providers/ollama/secrets/key": () =>
        json({ error: "bad key" }, 400),
      "PUT /api/ai/providers/ollama/secrets/other": () =>
        json({ set: true, restarts: [] }),
    });
    const { result } = renderHook(() => useSetSecret(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({
        name: "ollama",
        field: "other",
        value: "sk-one",
      });
      await result.current
        .mutateAsync({ name: "ollama", field: "key", value: "sk-two" })
        .catch(() => undefined);
    });
    await tick(0);
    expect(result.current.variables).toBeUndefined();
    const kept = JSON.stringify(
      client
        .getMutationCache()
        .getAll()
        .map((m) => m.state.variables),
    );
    expect(kept).not.toContain("sk-one");
    expect(kept).not.toContain("sk-two");
  });

  it("invalidateAI covers ai and the counts", async () => {
    const spy = vi.spyOn(client, "invalidateQueries");
    await invalidateAI(client);
    expect(spy.mock.calls.map(([f]) => JSON.stringify(f?.queryKey))).toEqual([
      '["ai"]',
      '["nav-counts"]',
    ]);
  });
});
