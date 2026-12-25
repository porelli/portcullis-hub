/**
 * Plan 7e Task 3: the provider body (the old aiProviderBody). The kind's
 * non-secret fields only, a litellm base_url never (TestAdminAIUIStatic's
 * T9 rule), never a secret field, deployments parsed with the bad line in
 * the error (Review Focus 2). The goldens are what the old function built.
 */
import { describe, it, expect } from "vitest";
import type { ProviderKindView, ProviderView } from "@portcullis/api";
import {
  fieldOptions,
  providerBody,
  providerFormOf,
  type ProviderForm,
} from "../lib/hub-settings/ai/provider-body";

const secret = (name: string, required = true) => ({
  name,
  label: name,
  secret: true,
  required,
  input: "password" as const,
});

const LITELLM: ProviderKindView = {
  kind: "litellm",
  label: "LiteLLM (installed here)",
  egress: "self_hosted",
  fetch: true,
  offered: true,
  fields: [
    {
      name: "instance",
      label: "LiteLLM instance",
      secret: false,
      required: true,
      input: "instance",
      options: ["litellm"],
    },
    // Not a field the API lists for litellm: the body leaves it out anyway.
    {
      name: "base_url",
      label: "Base URL",
      secret: false,
      required: false,
      input: "url",
    },
    secret("key"),
  ],
};
const COMPAT: ProviderKindView = {
  kind: "openai_compatible",
  label: "OpenAI-compatible",
  egress: "configured",
  fetch: true,
  offered: false,
  fields: [
    {
      name: "base_url",
      label: "Base URL",
      secret: false,
      required: true,
      input: "url",
    },
    secret("key", false),
  ],
};
const ANTHROPIC: ProviderKindView = {
  kind: "anthropic",
  label: "Anthropic",
  egress: "external",
  fetch: false,
  offered: true,
  fields: [
    {
      name: "base_url",
      label: "Base URL",
      secret: false,
      required: false,
      input: "url",
    },
    secret("key"),
  ],
};
const AZURE: ProviderKindView = {
  kind: "azure_openai",
  label: "Azure OpenAI",
  egress: "external",
  fetch: false,
  offered: true,
  fields: [
    {
      name: "instance_name",
      label: "Azure resource name",
      secret: false,
      required: false,
      input: "text",
    },
    {
      name: "base_url",
      label: "Base URL",
      secret: false,
      required: false,
      input: "url",
    },
    {
      name: "api_version",
      label: "API version",
      secret: false,
      required: true,
      input: "text",
    },
    {
      name: "deployments",
      label: "Deployments",
      secret: false,
      required: true,
      input: "deployments",
    },
    secret("key"),
  ],
};

const form = (over: Partial<ProviderForm>): ProviderForm => ({
  name: "",
  label: "",
  kind: "",
  fields: {},
  models: "",
  fetch: false,
  credentials: "admin",
  ...over,
});

describe("kind fields only; litellm base_url never sent", () => {
  it("litellm: instance, no base_url, no key", () => {
    const r = providerBody(
      form({
        name: " litellm-main ",
        label: " Team LiteLLM ",
        kind: "litellm",
        fields: {
          instance: "litellm",
          base_url: "http://litellm:4000",
          key: "sk-typed",
        },
        models: "gpt-4o\n\n mini \n",
        fetch: true,
      }),
      LITELLM,
    );
    expect(r.errors).toEqual({});
    expect(r.body).toEqual({
      name: "litellm-main",
      label: "Team LiteLLM",
      kind: "litellm",
      models: { fetch: true, list: ["gpt-4o", "mini"] },
      credentials: "admin",
      instance: "litellm",
    });
  });

  it("an optional field left empty is left out; fetch only where the kind fetches", () => {
    const r = providerBody(
      form({
        name: "anthropic",
        label: "Anthropic",
        kind: "anthropic",
        fields: { base_url: "  " },
        fetch: true,
        credentials: "per_person",
      }),
      ANTHROPIC,
    );
    expect(r.body).toEqual({
      name: "anthropic",
      label: "Anthropic",
      kind: "anthropic",
      models: { fetch: false, list: [] },
      credentials: "per_person",
    });
  });

  it("a field of another kind is never sent", () => {
    const r = providerBody(
      form({
        name: "o",
        label: "O",
        kind: "openai_compatible",
        fields: { base_url: "http://nas.lan:11434/v1", region: "eu-west-1" },
      }),
      COMPAT,
    );
    expect(r.body).toEqual({
      name: "o",
      label: "O",
      kind: "openai_compatible",
      models: { fetch: false, list: [] },
      credentials: "admin",
      base_url: "http://nas.lan:11434/v1",
    });
  });

  it("a required field left empty: Required., no body", () => {
    const r = providerBody(
      form({ name: "o", label: "O", kind: "openai_compatible", fields: {} }),
      COMPAT,
    );
    expect(r).toEqual({ errors: { base_url: "Required." } });
  });
});

describe("deployments parse with the line in the error", () => {
  it("a bad line", () => {
    const r = providerBody(
      form({
        name: "azure",
        label: "Azure",
        kind: "azure_openai",
        fields: {
          api_version: "2024-10-21",
          deployments: "gpt4o-eu = gpt-4o\nmini-eu gpt-4o-mini",
        },
      }),
      AZURE,
    );
    expect(r.body).toBeUndefined();
    expect(r.errors).toEqual({
      deployments: "Line 2: write “deployment = model” (mini-eu gpt-4o-mini).",
    });
  });

  it("good lines", () => {
    const r = providerBody(
      form({
        name: "azure",
        label: "Azure",
        kind: "azure_openai",
        fields: {
          instance_name: "acme",
          api_version: "2024-10-21",
          deployments: " gpt4o-eu = gpt-4o \n\nmini-eu=gpt-4o-mini",
        },
      }),
      AZURE,
    );
    expect(r.errors).toEqual({});
    expect(r.body).toEqual({
      name: "azure",
      label: "Azure",
      kind: "azure_openai",
      models: { fetch: false, list: [] },
      credentials: "admin",
      instance_name: "acme",
      api_version: "2024-10-21",
      deployments: { "gpt4o-eu": "gpt-4o", "mini-eu": "gpt-4o-mini" },
    });
  });

  it("empty deployments are required", () => {
    const r = providerBody(
      form({
        name: "a",
        label: "A",
        kind: "azure_openai",
        fields: { api_version: "v", deployments: "\n \n" },
      }),
      AZURE,
    );
    expect(r).toEqual({ errors: { deployments: "Required." } });
  });
});

describe("no secret field in a body", () => {
  it("a stray key is dropped", () => {
    const r = providerBody(
      form({
        name: "anthropic",
        label: "Anthropic",
        kind: "anthropic",
        fields: { key: "sk-ant-secret", base_url: "https://api.anthropic.com" },
      }),
      ANTHROPIC,
    );
    expect(r.body).not.toHaveProperty("key");
    expect(JSON.stringify(r.body)).not.toContain("sk-ant-secret");
    expect(r.body?.base_url).toBe("https://api.anthropic.com");
  });
});

describe("the form", () => {
  const azure: ProviderView = {
    name: "azure",
    label: "Azure EU",
    kind: "azure_openai",
    instance_name: "acme",
    api_version: "2024-10-21",
    deployments: { "gpt4o-eu": "gpt-4o", "mini-eu": "gpt-4o-mini" },
    models: { fetch: false, list: ["gpt-4o", "gpt-4o-mini"] },
    credentials: "per_person",
    secrets: { key: { set: true } },
    used_by: [],
  };

  it("edit: the provider as it is, a round trip gives its body", () => {
    const f = providerFormOf(azure, [LITELLM, AZURE]);
    expect(f).toEqual({
      name: "azure",
      label: "Azure EU",
      kind: "azure_openai",
      fields: {
        instance_name: "acme",
        base_url: "",
        api_version: "2024-10-21",
        deployments: "gpt4o-eu = gpt-4o\nmini-eu = gpt-4o-mini",
      },
      models: "gpt-4o\ngpt-4o-mini",
      fetch: false,
      credentials: "per_person",
    });
    expect(providerBody(f, AZURE).body).toEqual({
      name: "azure",
      label: "Azure EU",
      kind: "azure_openai",
      models: { fetch: false, list: ["gpt-4o", "gpt-4o-mini"] },
      credentials: "per_person",
      instance_name: "acme",
      api_version: "2024-10-21",
      deployments: { "gpt4o-eu": "gpt-4o", "mini-eu": "gpt-4o-mini" },
    });
  });

  it("add: the first offered kind, empty fields", () => {
    expect(providerFormOf(undefined, [COMPAT, ANTHROPIC, AZURE])).toEqual({
      name: "",
      label: "",
      kind: "anthropic",
      fields: { base_url: "" },
      models: "",
      fetch: false,
      credentials: "admin",
    });
    expect(providerFormOf(undefined, [COMPAT]).kind).toBe("");
  });

  it("the edited provider's own instance joins the options", () => {
    const spec = LITELLM.fields[0]!;
    expect(fieldOptions(spec)).toEqual(["litellm"]);
    expect(fieldOptions(spec, { instance: "litellm-old" })).toEqual([
      "litellm",
      "litellm-old",
    ]);
    expect(fieldOptions(spec, { instance: "litellm" })).toEqual(["litellm"]);
  });
});
