/**
 * Plan 7e Task 3: Settings → AI's pure model. settingsChanges is the old
 * aiSettingsChanges without enabled: only what changed is sent, key for
 * key (the golden bodies below are what the old function built for the
 * same form), and the bounds come from the view, never UI constants.
 */
import { describe, it, expect } from "vitest";
import type { AISettingsView, ProviderView } from "@portcullis/api";
import {
  AI_CLIENTS,
  AI_LIMITS,
  aiStatusLine,
  changeCount,
  credentialsWords,
  draftOf,
  egressText,
  kindOf,
  masterWarning,
  modelsWords,
  saveWarnings,
  secretStatus,
  settingsChanges,
  usedByWords,
} from "../lib/hub-settings/ai/model";

const BOUNDS = {
  offline_idle_days: { min: 1, max: 30 },
  offline_max_days: { min: 1, max: 90 },
  limits: {
    resource_rpm: { min: 1, max: 1000000 },
    resource_burst: { min: 1, max: 1000000 },
    person_rpm: { min: 1, max: 1000000 },
    tool_calls_rpm: { min: 1, max: 1000000 },
    confirmations_per_hour: { min: 1, max: 1000000 },
    mints_per_minute: { min: 1, max: 1000000 },
    fanout: { min: 1, max: 4 },
  },
};

function settings(over: Partial<AISettingsView> = {}): AISettingsView {
  return {
    enabled: true,
    gate_present: true,
    clients: {
      claude: { offered: true, admin: false },
      claude_code: { offered: true, admin: false },
      generic: { offered: false, admin: false },
    },
    portcullis_admin: true,
    portcullis_people: false,
    offline_idle_days: 7,
    offline_max_days: 30,
    limits: {
      resource_rpm: 60,
      resource_burst: 20,
      person_rpm: 120,
      tool_calls_rpm: 30,
      confirmations_per_hour: 10,
      mints_per_minute: 5,
      fanout: 4,
    },
    allowed_origins: ["https://chat.example.org"],
    bounds: BOUNDS,
    ...over,
  };
}

function provider(over: Partial<ProviderView> = {}): ProviderView {
  return {
    name: "ollama",
    label: "Ollama on the NAS",
    kind: "openai_compatible",
    base_url: "http://nas.lan:11434/v1",
    models: { fetch: true, list: ["llama3.3", "qwen2.5-coder"] },
    credentials: "admin",
    secrets: { key: { set: false } },
    used_by: [],
    ...over,
  };
}

describe("the rows", () => {
  it("clients verbatim, limits without the fanout constant", () => {
    expect(AI_CLIENTS).toEqual([
      [
        "claude",
        "Claude (claude.ai, Claude desktop, mobile)",
        "portcullis-ai-claude",
      ],
      ["claude_code", "Claude Code", "portcullis-ai-claude-code"],
      ["generic", "Other MCP clients", "portcullis-ai-generic"],
    ]);
    expect(AI_LIMITS.map(([k]) => k)).toEqual([
      "resource_rpm",
      "resource_burst",
      "person_rpm",
      "tool_calls_rpm",
      "confirmations_per_hour",
      "mints_per_minute",
      "fanout",
    ]);
    expect(AI_LIMITS[6]![1]).toBe(
      'Parallel app calls per "all my apps" request',
    );
  });

  it("the draft never holds enabled", () => {
    const d = draftOf(settings());
    expect(d).not.toHaveProperty("enabled");
    expect(d.offline_idle_days).toBe("7");
    expect(d.limits.fanout).toBe("4");
    expect(d.allowed_origins).toBe("https://chat.example.org");
  });
});

describe("only what changed is sent", () => {
  it("one client admin ticked", () => {
    const s = settings();
    const d = draftOf(s);
    d.clients.claude_code.admin = true;
    expect(settingsChanges(d, s)).toEqual({
      update: { clients: { claude_code: { admin: true } } },
      errors: {},
    });
    expect(changeCount(d, s)).toBe(1);
  });

  it("an origin added (trimmed, empty lines dropped)", () => {
    const s = settings();
    const d = draftOf(s);
    d.allowed_origins =
      "https://chat.example.org\n\n  https://other.example.org  \n";
    expect(settingsChanges(d, s)).toEqual({
      update: {
        allowed_origins: [
          "https://chat.example.org",
          "https://other.example.org",
        ],
      },
      errors: {},
    });
    expect(changeCount(d, s)).toBe(1);
  });

  it("nothing changed", () => {
    const s = settings();
    const d = draftOf(s);
    d.allowed_origins = "https://chat.example.org\n";
    d.offline_idle_days = " 07 ";
    expect(settingsChanges(d, s)).toEqual({ update: {}, errors: {} });
    expect(changeCount(d, s)).toBe(0);
  });

  it("several keys, as the old function built them", () => {
    const s = settings();
    const d = draftOf(s);
    d.portcullis_people = true;
    d.clients.claude.offered = false;
    d.clients.claude.admin = true;
    d.offline_max_days = "60";
    d.limits.fanout = "2";
    d.limits.resource_rpm = "100";
    expect(settingsChanges(d, s).update).toEqual({
      portcullis_people: true,
      clients: { claude: { offered: false, admin: true } },
      offline_max_days: 60,
      limits: { resource_rpm: 100, fanout: 2 },
    });
    expect(changeCount(d, s)).toBe(6);
  });
});

describe("bounds from the view, not constants", () => {
  it("out of bounds and not a whole number", () => {
    const s = settings({
      bounds: { ...BOUNDS, offline_idle_days: { min: 1, max: 14 } },
    });
    const d = draftOf(s);
    d.offline_idle_days = "20";
    let r = settingsChanges(d, s);
    expect(r.errors).toEqual({ "ai-idle": "Between 1 and 14." });
    expect(r.update).toEqual({});
    expect(changeCount(d, s)).toBe(1);

    d.offline_idle_days = "7d";
    r = settingsChanges(d, s);
    expect(r.errors).toEqual({
      "ai-idle": "Unused for at most must be a whole number",
    });
    expect(r.update).toEqual({});

    d.offline_idle_days = "7";
    d.offline_max_days = "";
    d.limits.fanout = "5";
    d.limits.person_rpm = "1.5";
    r = settingsChanges(d, s);
    expect(r.errors).toEqual({
      "ai-max": "At most must be a whole number",
      "ai-lim-fanout": "Between 1 and 4.",
      "ai-lim-person_rpm":
        "Requests per minute, per person across apps must be a whole number",
    });
    expect(r.update).toEqual({});
  });
});

describe("warnings and status words", () => {
  it("unticking a client warns; the master sentences", () => {
    expect(
      saveWarnings({ clients: { claude_code: { offered: false } } }),
    ).toEqual([
      "Unticking Claude Code deletes its Keycloak client: everyone's connections through it end.",
    ]);
    expect(
      saveWarnings({
        clients: { claude_code: { offered: true, admin: false } },
      }),
    ).toEqual([]);
    expect(saveWarnings({})).toEqual([]);
    expect(masterWarning(true)).toBe(
      "Switching AI support on restarts every enabled app whose AI support is switched on.",
    );
    expect(masterWarning(false)).toBe(
      "Switching AI support off refuses every AI request and restarts every enabled app whose AI support is switched on.",
    );
  });

  it("the three status lines", () => {
    const two = [provider(), provider({ name: "anthropic" })];
    expect(aiStatusLine(settings(), two)).toBe(
      "AI support is on · 2 of 3 clients offered · 2 model providers",
    );
    expect(aiStatusLine(settings({ enabled: false }), two)).toBe(
      "AI support is off · 2 of 3 clients offered · 2 model providers",
    );
    expect(aiStatusLine(settings({ gate_present: false }), two)).toBe(
      "AI support is on, but every request is refused: no mcp-gate",
    );
    expect(aiStatusLine(settings(), [provider()])).toBe(
      "AI support is on · 2 of 3 clients offered · 1 model provider",
    );
  });

  it("provider words", () => {
    expect(egressText("Anthropic")).toBe(
      "What people send on the AI page, and what their apps return to it, goes to Anthropic.",
    );
    expect(egressText("  ")).toBe(
      "What people send on the AI page, and what their apps return to it, goes to this provider.",
    );
    const date = (iso: string) =>
      iso === "2026-12-03T10:00:00Z" ? "3 Dec 2026" : "?";
    expect(
      secretStatus({ set: true, updated_at: "2026-12-03T10:00:00Z" }, date),
    ).toBe("set · updated 3 Dec 2026");
    expect(secretStatus({ set: false }, date)).toBe("not set");
    expect(secretStatus(undefined, date)).toBe("not set");
    expect(credentialsWords(provider({ credentials: "per_person" }))).toBe(
      "each person's own key",
    );
    expect(credentialsWords(provider())).toBe("the secrets here");
    expect(modelsWords(provider())).toBe(
      "llama3.3, qwen2.5-coder · also fetched",
    );
    expect(modelsWords(provider({ models: { fetch: false } }))).toBe("—");
    expect(modelsWords(provider({ models: { fetch: true } }))).toBe(
      "fetched from the provider",
    );
    expect(
      usedByWords(
        {
          instance: "librechat",
          group: "users librechat",
          people: 6,
          restarts: true,
        },
        "https://people.example.org/",
      ),
    ).toEqual({
      instance: "librechat",
      group: {
        name: "users librechat",
        href: "https://people.example.org/groups/?name=users%20librechat",
      },
      people: "6 people",
      restarts: true,
    });
    expect(
      usedByWords(
        { instance: "kids", group: "", people: null, restarts: false },
        "https://people.example.org/",
      ),
    ).toEqual({
      instance: "kids",
      people: "people unknown",
      restarts: false,
    });
    const kinds = [
      {
        kind: "anthropic",
        label: "Anthropic",
        egress: "external" as const,
        fetch: false,
        offered: true,
        fields: [],
      },
    ];
    expect(kindOf(kinds, "anthropic")?.label).toBe("Anthropic");
    expect(kindOf(kinds, "nope")).toBeUndefined();
  });
});
