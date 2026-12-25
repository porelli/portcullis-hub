/**
 * Settings → AI, the pure model (contract §15.11–15.12): the old UI's
 * AI_CLIENTS and AI_LIMITS rows, the AI support card's draft and what a
 * save sends (the old aiSettingsChanges without enabled: the master
 * switch applies on its own, Review Focus 5), and the words the cards
 * show. The bounds come from the view (settings.bounds), never constants.
 */
import type {
  AISettingsUpdate,
  AISettingsView,
  ProviderKindView,
  ProviderUse,
  ProviderView,
  SecretView,
} from "@portcullis/api";

export type AIClientKey = "claude" | "claude_code" | "generic";
export type AILimitKey = keyof AISettingsView["limits"];

/** The old AI_CLIENTS: [key, label, Keycloak client id], verbatim. */
export const AI_CLIENTS: ReadonlyArray<readonly [AIClientKey, string, string]> =
  [
    [
      "claude",
      "Claude (claude.ai, Claude desktop, mobile)",
      "portcullis-ai-claude",
    ],
    ["claude_code", "Claude Code", "portcullis-ai-claude-code"],
    ["generic", "Other MCP clients", "portcullis-ai-generic"],
  ];

/** The old AI_LIMITS: [key, label]; fanout's "(at most 4)" now comes from the bounds. */
export const AI_LIMITS: ReadonlyArray<readonly [AILimitKey, string]> = [
  ["resource_rpm", "Requests per minute, per person and app"],
  ["resource_burst", "Burst, per person and app"],
  ["person_rpm", "Requests per minute, per person across apps"],
  ["tool_calls_rpm", "Tool calls per minute, per person and app"],
  ["confirmations_per_hour", "Confirmations started, per person per hour"],
  ["mints_per_minute", "App credentials created, per person per minute"],
  ["fanout", 'Parallel app calls per "all my apps" request'],
];

/** The connection-length fields: [key, field id, label] (the old num() words). */
const DAYS: ReadonlyArray<
  readonly ["offline_idle_days" | "offline_max_days", string, string]
> = [
  ["offline_idle_days", "ai-idle", "Unused for at most"],
  ["offline_max_days", "ai-max", "At most"],
];

type ClientFlags = { offered: boolean; admin: boolean };

/** The AI support card's draft. It never holds enabled (the master switch applies at once). */
export interface AIDraft {
  clients: Record<AIClientKey, ClientFlags>;
  portcullis_admin: boolean;
  portcullis_people: boolean;
  offline_idle_days: string;
  offline_max_days: string;
  limits: Record<string, string>;
  allowed_origins: string;
}

const flagsOf = (s: AISettingsView, k: AIClientKey): ClientFlags => {
  const c = (s.clients || {})[k] || ({} as Partial<ClientFlags>);
  return { offered: !!c.offered, admin: !!c.admin };
};

const str = (v: unknown): string =>
  v === undefined || v === null ? "" : String(v);

export function draftOf(s: AISettingsView): AIDraft {
  const clients = {} as Record<AIClientKey, ClientFlags>;
  for (const [k] of AI_CLIENTS) clients[k] = flagsOf(s, k);
  const limits: Record<string, string> = {};
  for (const [k] of AI_LIMITS) limits[k] = str((s.limits || {})[k]);
  return {
    clients,
    portcullis_admin: !!s.portcullis_admin,
    portcullis_people: !!s.portcullis_people,
    offline_idle_days: str(s.offline_idle_days),
    offline_max_days: str(s.offline_max_days),
    limits,
    allowed_origins: (s.allowed_origins || []).join("\n"),
  };
}

const originsOf = (text: string): string[] =>
  text
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);

type Num = { ok: true; v: number } | { ok: false; error: string };

/** The old num(): a whole number, then (new) within the view's bounds. */
function num(
  raw: string,
  label: string,
  bound?: { min: number; max: number },
): Num {
  const t = String(raw).trim();
  if (!/^[0-9]+$/.test(t))
    return { ok: false, error: label + " must be a whole number" };
  const v = parseInt(t, 10);
  if (bound && (v < bound.min || v > bound.max))
    return { ok: false, error: `Between ${bound.min} and ${bound.max}.` };
  return { ok: true, v };
}

/**
 * The draft's changes against the stored settings: only what changed,
 * key for key as the old aiSettingsChanges (without enabled). A field in
 * error is never sent; errors are keyed by field id (ai-idle, ai-max,
 * ai-lim-<k>).
 */
export function settingsChanges(
  d: AIDraft,
  s: AISettingsView,
): { update: AISettingsUpdate; errors: Record<string, string> } {
  const u: AISettingsUpdate = {};
  const errors: Record<string, string> = {};
  for (const k of ["portcullis_admin", "portcullis_people"] as const)
    if (d[k] !== !!s[k]) u[k] = d[k];
  const clients: NonNullable<AISettingsUpdate["clients"]> = {};
  for (const [k] of AI_CLIENTS) {
    const was = flagsOf(s, k);
    for (const f of ["offered", "admin"] as const) {
      const v = !!d.clients[k]?.[f];
      if (v !== was[f]) (clients[k] = clients[k] || {})[f] = v;
    }
  }
  if (Object.keys(clients).length) u.clients = clients;
  for (const [k, id, label] of DAYS) {
    const n = num(d[k], label, s.bounds?.[k]);
    if (!n.ok) errors[id] = n.error;
    else if (n.v !== s[k]) u[k] = n.v;
  }
  const limits: NonNullable<AISettingsUpdate["limits"]> = {};
  for (const [k, label] of AI_LIMITS) {
    const n = num(d.limits[k] ?? "", label, s.bounds?.limits?.[k]);
    if (!n.ok) errors["ai-lim-" + k] = n.error;
    else if (n.v !== (s.limits || {})[k]) limits[k] = n.v;
  }
  if (Object.keys(limits).length) u.limits = limits;
  const origins = originsOf(d.allowed_origins);
  if (origins.join("\n") !== (s.allowed_origins || []).join("\n"))
    u.allowed_origins = origins;
  return { update: u, errors };
}

/** A number field differs: an invalid value counts as a change, "07" against 7 doesn't. */
const numChanged = (raw: string, was: unknown): boolean => {
  const t = String(raw).trim();
  return !/^[0-9]+$/.test(t) || parseInt(t, 10) !== was;
};

/** The number of changed leaf values: one per client flag, per limit, per field (useCardDraft's count). */
export function changeCount(d: AIDraft, s: AISettingsView): number {
  let n = 0;
  for (const k of ["portcullis_admin", "portcullis_people"] as const)
    if (d[k] !== !!s[k]) n++;
  for (const [k] of AI_CLIENTS) {
    const was = flagsOf(s, k);
    for (const f of ["offered", "admin"] as const)
      if (!!d.clients[k]?.[f] !== was[f]) n++;
  }
  for (const [k] of DAYS) if (numChanged(d[k], s[k])) n++;
  for (const [k] of AI_LIMITS)
    if (numChanged(d.limits[k] ?? "", (s.limits || {})[k])) n++;
  if (
    originsOf(d.allowed_origins).join("\n") !==
    (s.allowed_origins || []).join("\n")
  )
    n++;
  return n;
}

/** The old save's warnings, without the master's: one line per client unticked. */
export function saveWarnings(u: AISettingsUpdate): string[] {
  const out: string[] = [];
  for (const [k, label] of AI_CLIENTS) {
    if (u.clients?.[k]?.offered === false) {
      out.push(
        "Unticking " +
          label +
          " deletes its Keycloak client: everyone's connections through it end.",
      );
    }
  }
  return out;
}

/** The old save's enabled warning, for the master switch's dialog. */
export function masterWarning(on: boolean): string {
  return on
    ? "Switching AI support on restarts every enabled app whose AI support is switched on."
    : "Switching AI support off refuses every AI request and restarts every enabled app whose AI support is switched on.";
}

/** The section's status line; the providers part is left out until they have loaded. */
export function aiStatusLine(
  s: AISettingsView,
  providers?: ProviderView[],
): string {
  if (s.enabled && !s.gate_present)
    return "AI support is on, but every request is refused: no mcp-gate";
  const offered = AI_CLIENTS.filter(([k]) => flagsOf(s, k).offered).length;
  const parts = [
    `AI support is ${s.enabled ? "on" : "off"}`,
    `${offered} of ${AI_CLIENTS.length} clients offered`,
  ];
  if (providers) parts.push(providersWords(providers.length));
  return parts.join(" · ");
}

/** The status line's providers part: "1 model provider", "2 model providers". */
export function providersWords(n: number): string {
  return `${n} model provider${n === 1 ? "" : "s"}`;
}

/** The egress note (the old aiEgress); an empty label is "this provider". */
export function egressText(label: string): string {
  return (
    "What people send on the AI page, and what their apps return to it, goes to " +
    ((label || "").trim() || "this provider") +
    "."
  );
}

/** The old aiSecretStatus: "set · updated <date>" or "not set" (date: useHubTime().date). */
export function secretStatus(
  sv: SecretView | null | undefined,
  date: (iso: string) => string,
): string {
  if (!sv || !sv.set) return "not set";
  return sv.updated_at ? "set · updated " + date(sv.updated_at) : "set";
}

export function credentialsWords(p: Pick<ProviderView, "credentials">): string {
  return p.credentials === "per_person"
    ? "each person's own key"
    : "the secrets here";
}

/** The models column: the list, then "also fetched"; fetched only: "fetched from the provider"; none: "—". */
export function modelsWords(p: Pick<ProviderView, "models">): string {
  const list = p.models?.list || [];
  const fetch = !!p.models?.fetch;
  if (!list.length) return fetch ? "fetched from the provider" : "—";
  return list.join(", ") + (fetch ? " · also fetched" : "");
}

export interface UsedByWords {
  instance: string;
  /** None: "no access group". */
  group?: { name: string; href: string };
  people: string;
  restarts: boolean;
}

/** One "Used by" line; the group links to its page on people.<domain>. */
export function usedByWords(u: ProviderUse, peopleUrl: string): UsedByWords {
  const out: UsedByWords = {
    instance: u.instance,
    people:
      u.people === null || u.people === undefined
        ? "people unknown"
        : `${u.people} people`,
    restarts: !!u.restarts,
  };
  if (u.group) {
    out.group = {
      name: u.group,
      href: `${String(peopleUrl || "").replace(/\/+$/, "")}/groups/?name=${encodeURIComponent(u.group)}`,
    };
  }
  return out;
}

/** The kind's view (GET /api/ai/providers' kinds), or undefined: an unknown kind can't be edited. */
export function kindOf(
  kinds: readonly ProviderKindView[] | undefined,
  k: string,
): ProviderKindView | undefined {
  return (kinds || []).find((x) => x.kind === k);
}
