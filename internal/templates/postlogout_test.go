package templates

import (
	"strings"
	"testing"
)

// TestPostLogoutRedirectURIs (contract §8 "Post-logout redirect URIs"):
// keycloak_clients[].post_logout_redirect_uri(s) expand like the redirect
// URIs ({{HOST_<ROUTER>}} → the instance's hostname, {{DOMAIN}} → the main
// domain) and must be https URLs on the app's own hosts: no wildcard, no
// other host, no query, no "+".
func TestPostLogoutRedirectURIs(t *testing.T) {
	good := `name: X
instances: multi
ai: {unsupported: "test fixture"}
auth:
  method: native-oidc
  group_access: true
  access_group: users_x
keycloak_clients:
  - client_id: x
    redirect_uri: https://{{HOST_APP}}/cb
    post_logout_redirect_uri: https://{{HOST_APP}}/login
  - client_id: y
    redirect_uri: https://{{HOST_APP}}/cb2
    post_logout_redirect_uris: ["https://{{HOST_APP}}/", "https://{{HOST_APP}}/bye"]
`
	ts := discoverOne(t, good, accessCompose)
	if len(ts) != 1 {
		t.Fatal("valid manifest not loaded")
	}
	cat := ts[0]
	if got := cat.Manifest.Clients[0].PostLogoutRedirectURI; got != "https://app.example.org/login" {
		t.Errorf("catalog post-logout = %s", got)
	}
	if got := strings.Join(cat.Manifest.Clients[1].PostLogoutRedirectURIs, ","); got != "https://app.example.org/,https://app.example.org/bye" {
		t.Errorf("catalog post-logout list = %s", got)
	}
	v, err := cat.Instance("x-b", map[string]string{"app": "app-b.example.org"}, "example.org")
	if err != nil {
		t.Fatal(err)
	}
	if got := v.Manifest.Clients[0].PostLogoutRedirectURI; got != "https://app-b.example.org/login" {
		t.Errorf("instance post-logout = %s", got)
	}
	if got := strings.Join(v.Manifest.Clients[1].PostLogoutRedirectURIs, ","); got != "https://app-b.example.org/,https://app-b.example.org/bye" {
		t.Errorf("instance post-logout list = %s", got)
	}
	if got := strings.Join(v.Manifest.Clients[0].PostLogoutURIs(), ","); got != "https://app-b.example.org/login" {
		t.Errorf("PostLogoutURIs (single) = %s", got)
	}
	if got := strings.Join(v.Manifest.Clients[1].PostLogoutURIs(), ","); got != "https://app-b.example.org/,https://app-b.example.org/bye" {
		t.Errorf("PostLogoutURIs (list) = %s", got)
	}
	if got := (KeycloakClient{}).PostLogoutURIs(); got != nil {
		t.Errorf("PostLogoutURIs without the field = %v", got)
	}

	// A single template may name <sub>.{{DOMAIN}}.
	single := "name: X\nai: {unsupported: test fixture}\nauth:\n  method: native-oidc\n  group_access: true\nkeycloak_clients:\n  - {client_id: x, redirect_uri: \"https://app.{{DOMAIN}}/cb\", post_logout_redirect_uri: \"https://app.{{DOMAIN}}/login\"}\n"
	if ts := discoverOne(t, single, accessCompose); len(ts) != 1 || ts[0].Manifest.Clients[0].PostLogoutRedirectURI != "https://app.example.org/login" {
		t.Errorf("single <sub>.{{DOMAIN}}: %+v", ts)
	}

	head := "name: X\nai: {unsupported: test fixture}\nauth:\n  method: native-oidc\n  group_access: true\nkeycloak_clients:\n  - {client_id: x, redirect_uri: \"https://{{HOST_APP}}/cb\", "
	bad := map[string]string{
		"http":           `post_logout_redirect_uri: "http://{{HOST_APP}}/login"}`,
		"foreign host":   `post_logout_redirect_uri: "https://evil.example.com/login"}`,
		"wildcard":       `post_logout_redirect_uri: "https://{{HOST_APP}}/*"}`,
		"wildcard mid":   `post_logout_redirect_uri: "https://{{HOST_APP}}/a*b"}`,
		"plus":           `post_logout_redirect_uri: "+"}`,
		"bare wildcard":  `post_logout_redirect_uri: "*"}`,
		"query":          `post_logout_redirect_uri: "https://{{HOST_APP}}/login?x=1"}`,
		"fragment":       `post_logout_redirect_uri: "https://{{HOST_APP}}/login#x"}`,
		"userinfo":       `post_logout_redirect_uri: "https://u@{{HOST_APP}}/login"}`,
		"unknown router": `post_logout_redirect_uri: "https://{{HOST_NOPE}}/login"}`,
		"list wildcard":  `post_logout_redirect_uris: ["https://{{HOST_APP}}/login", "https://{{HOST_APP}}/*"]}`,
		"list foreign":   `post_logout_redirect_uris: ["https://{{HOST_APP}}/login", "https://evil.example.com/"]}`,
		"list empty":     `post_logout_redirect_uris: []}`,
		"both":           `post_logout_redirect_uri: "https://{{HOST_APP}}/a", post_logout_redirect_uris: ["https://{{HOST_APP}}/b"]}`,
	}
	for name, tail := range bad {
		if got := discoverOne(t, head+tail+"\n", accessCompose); len(got) != 0 {
			t.Errorf("%s: loaded", name)
		}
	}
	multi := "name: X\ninstances: multi\nai: {unsupported: test fixture}\nauth:\n  method: native-oidc\n  group_access: true\n  access_group: users_x\nkeycloak_clients:\n  - {client_id: x, redirect_uri: \"https://{{HOST_APP}}/cb\", "
	for name, tail := range map[string]string{
		"multi on DOMAIN":      `post_logout_redirect_uri: "https://app.{{DOMAIN}}/login"}`,
		"multi list on DOMAIN": `post_logout_redirect_uris: ["https://{{HOST_APP}}/", "https://app.{{DOMAIN}}/login"]}`,
		"multi core host":      `post_logout_redirect_uri: "https://auth.{{DOMAIN}}/login"}`,
	} {
		if got := discoverOne(t, multi+tail+"\n", accessCompose); len(got) != 0 {
			t.Errorf("%s: loaded", name)
		}
	}
}
