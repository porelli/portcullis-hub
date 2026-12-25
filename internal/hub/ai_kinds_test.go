package hub

import (
	"encoding/json"
	"slices"
	"testing"

	"github.com/portcullis/hub/internal/templates"
)

// TestProviderKindViews (contract §15.12, Hub UI Plan 7e): GET
// /api/ai/providers' kinds — the seven kinds in the old UI's order, the
// old UI's words, each field's input and whether it's required or
// secret, the LiteLLM instances, and offered only for a kind an
// installed AI page declares (chatSupportsLocked).
func TestProviderKindViews(t *testing.T) {
	f, _ := aiFixture(t, "{openai_compatible: many, litellm: many}", nil)
	if err := f.h.CreateInstance("litellm", "litellm-2", nil); err != nil {
		t.Fatal(err)
	}
	views := f.h.ProviderKindViews()
	var kinds []string
	by := map[string]ProviderKindView{}
	for _, v := range views {
		kinds = append(kinds, v.Kind)
		by[v.Kind] = v
	}
	if !slices.Equal(kinds, templates.ProviderKinds) ||
		!slices.Equal(kinds, []string{"litellm", "openai_compatible", "anthropic", "openai", "google", "bedrock", "azure_openai"}) {
		t.Fatalf("kinds = %v", kinds)
	}
	labels := map[string]string{
		"litellm":           "LiteLLM (installed here)",
		"openai_compatible": "OpenAI-compatible (Ollama, vLLM, LocalAI, OpenRouter, Mistral, …)",
		"anthropic":         "Anthropic", "openai": "OpenAI", "google": "Google",
		"bedrock": "Amazon Bedrock", "azure_openai": "Azure OpenAI",
	}
	egress := map[string]string{"litellm": "self_hosted", "openai_compatible": "configured", "anthropic": "external",
		"openai": "external", "google": "external", "bedrock": "external", "azure_openai": "external"}
	fetch := map[string]bool{"litellm": true, "openai_compatible": true, "openai": true}
	offered := map[string]bool{"litellm": true, "openai_compatible": true}
	for _, k := range kinds {
		v := by[k]
		if v.Label != labels[k] || v.Egress != egress[k] || v.Fetch != fetch[k] || v.Offered != offered[k] {
			t.Errorf("%s = label %q egress %q fetch %v offered %v", k, v.Label, v.Egress, v.Fetch, v.Offered)
		}
		if v.Fields == nil {
			t.Errorf("%s: fields nil", k)
		}
		// Non-secret fields in the old order, then the secrets.
		seenSecret := false
		for _, fs := range v.Fields {
			if fs.Secret {
				seenSecret = true
				if fs.Input != "password" {
					t.Errorf("%s.%s: secret input %q", k, fs.Name, fs.Input)
				}
			} else if seenSecret {
				t.Errorf("%s: field %s after a secret", k, fs.Name)
			}
		}
		// The secret fields are exactly the kind's (the secret route's).
		var sec []string
		for _, fs := range v.Fields {
			if fs.Secret {
				sec = append(sec, fs.Name)
			}
		}
		if !slices.Equal(sec, ProviderKinds[k].SecretFields()) {
			t.Errorf("%s: secrets %v, want %v", k, sec, ProviderKinds[k].SecretFields())
		}
	}

	want := map[string][]ProviderFieldSpec{
		"azure_openai": {
			{Name: "instance_name", Label: "Azure resource name (or a base URL)", Input: "text"},
			{Name: "base_url", Label: "Base URL", Input: "url"},
			{Name: "api_version", Label: "API version", Required: true, Input: "text"},
			{Name: "deployments", Label: "Deployments (one per line: deployment = model)", Required: true, Input: "deployments"},
			{Name: "key", Label: "API key", Secret: true, Required: true, Input: "password"},
		},
		"bedrock": {
			{Name: "region", Label: "AWS region", Required: true, Input: "region"},
			{Name: "access_key_id", Label: "Access key ID", Secret: true, Required: true, Input: "password"},
			{Name: "secret_access_key", Label: "Secret access key", Secret: true, Required: true, Input: "password"},
		},
		"openai_compatible": {
			{Name: "base_url", Label: "Base URL", Required: true, Input: "url"},
			{Name: "key", Label: "API key", Secret: true, Input: "password", Note: "Ollama needs none"},
		},
		"anthropic": {
			{Name: "base_url", Label: "Base URL", Input: "url"},
			{Name: "key", Label: "API key", Secret: true, Required: true, Input: "password"},
		},
		"litellm": {
			{Name: "instance", Label: "LiteLLM instance", Required: true, Input: "instance",
				Options: []string{"litellm", "litellm-2", "litellm-lab"}},
			{Name: "key", Label: "Virtual key", Secret: true, Required: true, Input: "password"},
		},
	}
	for k, w := range want {
		if got := by[k].Fields; !sameJSON(t, got, w) {
			t.Errorf("%s fields =\n%s\nwant\n%s", k, mustJSON(t, got), mustJSON(t, w))
		}
	}

	// The JSON shape: no omitted list where the UI expects one.
	b := mustJSON(t, by["litellm"])
	var m map[string]any
	json.Unmarshal([]byte(b), &m)
	for _, key := range []string{"kind", "label", "egress", "fetch", "offered", "fields"} {
		if _, ok := m[key]; !ok {
			t.Errorf("litellm view lacks %q: %s", key, b)
		}
	}

	// Without the catalog's litellm template: no "litellm" option.
	f2, _ := aiFixture(t, "{openai_compatible: many}", nil)
	f2.h.mu.Lock()
	f2.h.templates = slices.DeleteFunc(f2.h.templates, func(tp templates.Template) bool { return tp.ID == "litellm" })
	f2.h.mu.Unlock()
	for _, v := range f2.h.ProviderKindViews() {
		if v.Kind == "litellm" {
			if o := v.Fields[0].Options; !slices.Equal(o, []string{"litellm-lab"}) {
				t.Errorf("options without the template = %v", o)
			}
			if v.Offered {
				t.Error("litellm offered without an AI page declaring it")
			}
		}
	}
}

func sameJSON(t *testing.T, a, b any) bool { t.Helper(); return mustJSON(t, a) == mustJSON(t, b) }
