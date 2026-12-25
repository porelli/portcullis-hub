/**
 * Settings → AI, a model provider's definition (contract §15.12): the
 * sheet's form and the body it sends (the old aiProviderBody). The body
 * carries the kind's non-secret fields only, never a secret field (each
 * secret goes on its own PUT …/secrets/{field}), and never a litellm
 * provider's base_url (the Hub's own: shown, a posted one is a 400).
 */
import type {
  ModelProviderInput,
  ProviderFieldSpec,
  ProviderKindView,
  ProviderView,
} from "@portcullis/api";
import { kindOf } from "./model";

export interface ProviderForm {
  name: string;
  label: string;
  kind: string;
  /** Each non-secret field's text (deployments: one "deployment = model" per line). */
  fields: Record<string, string>;
  /** One model per line. */
  models: string;
  fetch: boolean;
  credentials: "admin" | "per_person";
}

/** The kind's fields a body may carry: not secret, and not a litellm base_url. */
function bodyFields(kind: ProviderKindView): ProviderFieldSpec[] {
  return kind.fields.filter(
    (f) => !f.secret && !(kind.kind === "litellm" && f.name === "base_url"),
  );
}

const lines = (text: string): string[] =>
  String(text || "")
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);

const DEPLOYMENT = /^([^=\s]+)\s*=\s*(\S+)$/;

/**
 * The definition's body, or the errors at their fields (no body then):
 * a required field left empty is "Required."; a deployments line that
 * isn't "deployment = model" names its line (counted in the text as
 * typed, blank lines included) and the line itself.
 */
export function providerBody(
  f: ProviderForm,
  kind: ProviderKindView,
): { body?: ModelProviderInput; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const body: ModelProviderInput = {
    name: f.name.trim(),
    label: f.label.trim(),
    kind: kind.kind,
    models: { fetch: kind.fetch && !!f.fetch, list: lines(f.models) },
    credentials: f.credentials === "per_person" ? "per_person" : "admin",
  };
  const out = body as ModelProviderInput & Record<string, unknown>;
  for (const spec of bodyFields(kind)) {
    const raw = f.fields[spec.name] ?? "";
    if (spec.input === "deployments" || spec.name === "deployments") {
      const d: Record<string, string> = {};
      const all = raw.split("\n");
      for (let i = 0; i < all.length; i++) {
        const line = all[i]!.trim();
        if (!line) continue;
        const m = DEPLOYMENT.exec(line);
        if (!m) {
          errors[spec.name] =
            `Line ${i + 1}: write “deployment = model” (${line}).`;
          break;
        }
        d[m[1]!] = m[2]!;
      }
      if (errors[spec.name]) continue;
      if (Object.keys(d).length) out[spec.name] = d;
      else if (spec.required) errors[spec.name] = "Required.";
      continue;
    }
    const v = raw.trim();
    if (v) out[spec.name] = v;
    else if (spec.required) errors[spec.name] = "Required.";
  }
  return Object.keys(errors).length ? { errors } : { body, errors };
}

/** A provider field's text in the form (deployments as "deployment = model" lines). */
function fieldText(p: ProviderView, name: string): string {
  const v = (p as ProviderView & Record<string, unknown>)[name];
  if (name === "deployments" && v && typeof v === "object") {
    return Object.entries(v as Record<string, string>)
      .map(([d, m]) => d + " = " + m)
      .join("\n");
  }
  return typeof v === "string" ? v : "";
}

/**
 * The sheet's form: for edit, the provider as it is (its name and kind
 * fixed); for add, the first offered kind with empty fields (kind ''
 * when no kind is offered).
 */
export function providerFormOf(
  p: ProviderView | undefined,
  kinds: readonly ProviderKindView[],
): ProviderForm {
  const kind = p ? kindOf(kinds, p.kind) : kinds.find((k) => k.offered);
  const fields: Record<string, string> = {};
  for (const spec of kind ? bodyFields(kind) : [])
    fields[spec.name] = p ? fieldText(p, spec.name) : "";
  if (!p)
    return {
      name: "",
      label: "",
      kind: kind?.kind ?? "",
      fields,
      models: "",
      fetch: false,
      credentials: "admin",
    };
  return {
    name: p.name,
    label: p.label || "",
    kind: p.kind,
    fields,
    models: (p.models?.list || []).join("\n"),
    fetch: !!p.models?.fetch,
    credentials: p.credentials === "per_person" ? "per_person" : "admin",
  };
}

/**
 * A field's choices (input instance: the API's LiteLLM instances), plus
 * the edited provider's own instance when the list lacks it (the old
 * aiKindFieldsHtml did the same: its instance may be gone).
 */
export function fieldOptions(
  spec: ProviderFieldSpec,
  p?: Pick<ProviderView, "instance">,
): string[] {
  const opts = [...(spec.options || [])];
  if (spec.input === "instance" && p?.instance && !opts.includes(p.instance))
    opts.push(p.instance);
  return opts;
}
