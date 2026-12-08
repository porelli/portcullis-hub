package keycloak_test

import (
	"context"
	"testing"

	"github.com/portcullis/hub/internal/keycloak"
	"github.com/portcullis/hub/internal/keycloak/kctest"
)

const attrPostLogout = "post.logout.redirect.uris"

// TestPostLogoutRedirectURIs (contract §8 "Post-logout redirect URIs"):
// the spec's post-logout URIs become the client's "Valid post logout
// redirect URIs" (attribute post.logout.redirect.uris, "##"-separated) on
// create and on reconcile; a spec without any leaves the client's setting
// as it is (no "+", no wildcard); a hostname change moves them.
func TestPostLogoutRedirectURIs(t *testing.T) {
	ctx := context.Background()
	kc := kctest.New(t)
	c := keycloak.New(kc.HTTP.URL, "admin", "admin")
	hosts := []string{"cloud.example.org"}
	spec := keycloak.ClientSpec{ClientID: "oxicloud", TemplateID: "oxicloud", AllowedHosts: hosts,
		RedirectURIs:           []string{"https://cloud.example.org/cb"},
		PostLogoutRedirectURIs: []string{"https://cloud.example.org/login", "https://cloud.example.org/"}}
	if _, err := c.RegisterClient(ctx, spec); err != nil {
		t.Fatal(err)
	}
	want := "https://cloud.example.org/login##https://cloud.example.org/"
	if got := kc.ClientByClientID("oxicloud").Attributes[attrPostLogout]; got != want {
		t.Errorf("created: %q, want %q", got, want)
	}
	// Reconcile re-asserts it over a stale value.
	kc.With(func() {
		for _, cl := range kc.Clients {
			cl.Attributes[attrPostLogout] = "https://stale.example.org/x"
		}
	})
	if _, err := c.RegisterClient(ctx, spec); err != nil {
		t.Fatal(err)
	}
	if got := kc.ClientByClientID("oxicloud").Attributes[attrPostLogout]; got != want {
		t.Errorf("reconciled: %q", got)
	}
	// A spec without any leaves the client's setting.
	none := spec
	none.PostLogoutRedirectURIs = nil
	if _, err := c.RegisterClient(ctx, none); err != nil {
		t.Fatal(err)
	}
	if got := kc.ClientByClientID("oxicloud").Attributes[attrPostLogout]; got != want {
		t.Errorf("spec without any: %q", got)
	}
	// A new client without any gets no attribute at all (Keycloak's default).
	plain := keycloak.ClientSpec{ClientID: "plain", TemplateID: "plain", AllowedHosts: []string{"plain.example.org"}, RedirectURIs: []string{"https://plain.example.org/cb"}}
	if _, err := c.RegisterClient(ctx, plain); err != nil {
		t.Fatal(err)
	}
	if v, ok := kc.ClientByClientID("plain").Attributes[attrPostLogout]; ok {
		t.Errorf("client without post-logout URIs got %q", v)
	}
	// A hostname change moves them with the host; an entry on another host
	// stays.
	kc.With(func() {
		for _, cl := range kc.Clients {
			if cl.ClientID == "oxicloud" {
				cl.Attributes[attrPostLogout] = want + "##https://keep.example.org/x"
			}
		}
	})
	moved := spec
	moved.AllowedHosts = []string{"cloud.example.org", "files.example.org"}
	moved.RedirectURIs = []string{"https://files.example.org/cb"}
	moved.PostLogoutRedirectURIs = []string{"https://files.example.org/login", "https://files.example.org/"}
	if err := c.UpdateClientHosts(ctx, moved, []string{"https://cloud.example.org/cb"}, map[string]string{"cloud.example.org": "files.example.org"}); err != nil {
		t.Fatal(err)
	}
	if got := kc.ClientByClientID("oxicloud").Attributes[attrPostLogout]; got != "https://files.example.org/login##https://files.example.org/##https://keep.example.org/x" {
		t.Errorf("after a host change: %q", got)
	}
	// A host change re-adds a missing one.
	kc.With(func() {
		for _, cl := range kc.Clients {
			if cl.ClientID == "oxicloud" {
				delete(cl.Attributes, attrPostLogout)
			}
		}
	})
	if err := c.UpdateClientHosts(ctx, moved, nil, map[string]string{}); err != nil {
		t.Fatal(err)
	}
	if got := kc.ClientByClientID("oxicloud").Attributes[attrPostLogout]; got != "https://files.example.org/login##https://files.example.org/" {
		t.Errorf("re-added: %q", got)
	}
	// A host change of a client without any adds none.
	plainMoved := plain
	plainMoved.AllowedHosts = []string{"plain.example.org", "p2.example.org"}
	plainMoved.RedirectURIs = []string{"https://p2.example.org/cb"}
	if err := c.UpdateClientHosts(ctx, plainMoved, []string{"https://plain.example.org/cb"}, map[string]string{"plain.example.org": "p2.example.org"}); err != nil {
		t.Fatal(err)
	}
	if v, ok := kc.ClientByClientID("plain").Attributes[attrPostLogout]; ok {
		t.Errorf("host change added %q", v)
	}
}

// TestPostLogoutRedirectURIsRefused: never a wildcard, never "+", https
// only, the app's own hosts only — refused before anything is written.
func TestPostLogoutRedirectURIsRefused(t *testing.T) {
	ctx := context.Background()
	for name, uri := range map[string]string{
		"wildcard":     "https://cloud.example.org/*",
		"wildcard mid": "https://cloud.example.org/a*b",
		"bare star":    "*",
		"plus":         "+",
		"http":         "http://cloud.example.org/login",
		"foreign host": "https://evil.example.com/login",
		"sub of own":   "https://x.cloud.example.org/login",
		"userinfo":     "https://u@cloud.example.org/login",
		"separator":    "https://cloud.example.org/a##https://evil.example.com/",
		"relative":     "/login",
		"empty":        "",
	} {
		kc := kctest.New(t)
		c := keycloak.New(kc.HTTP.URL, "admin", "admin")
		spec := keycloak.ClientSpec{ClientID: "oxicloud", TemplateID: "oxicloud", AllowedHosts: []string{"cloud.example.org"},
			RedirectURIs: []string{"https://cloud.example.org/cb"}, PostLogoutRedirectURIs: []string{"https://cloud.example.org/login", uri}}
		if _, err := c.RegisterClient(ctx, spec); err == nil {
			t.Errorf("%s: registered", name)
		}
		if kc.ClientByClientID("oxicloud") != nil {
			t.Errorf("%s: client created", name)
		}
		// Existing client: neither reconcile nor a host change writes it.
		kc.AddClient("oxicloud", map[string]string{keycloak.OwnerAttr: "oxicloud"})
		puts := kc.CountCalls("PUT ")
		if _, err := c.RegisterClient(ctx, spec); err == nil {
			t.Errorf("%s: reconciled", name)
		}
		if err := c.UpdateClientHosts(ctx, spec, nil, map[string]string{}); err == nil {
			t.Errorf("%s: host change accepted", name)
		}
		if got := kc.CountCalls("PUT "); got != puts {
			t.Errorf("%s: %d PUTs", name, got-puts)
		}
	}
}
