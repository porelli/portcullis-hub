package hub

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/keycloak"
	"github.com/portcullis/hub/internal/keycloak/kctest"
)

// cloud is oxicloud-like: its logout sends post_logout_redirect_uri.
const plCloudManifest = `name: Cloud
category: files
instances: multi
ai: {unsupported: "test fixture"}
auth:
  method: native-oidc
  sso: true
  group_access: true
  access_group: users_cloud
keycloak_clients:
  - client_id: cloud
    redirect_uri: https://{{HOST_CLOUD}}/api/auth/oidc/callback
    post_logout_redirect_uri: https://{{HOST_CLOUD}}/login
`

const plCloudCompose = "services:\n  web:\n    image: x\n    labels:\n" +
	"      traefik.http.routers.cloud.rule: Host(`${PORTCULLIS_HOST_CLOUD:-cloud.portcullis.local}`)\n"

// TestPostLogoutRedirectURIRegistered: enable registers the template's
// post_logout_redirect_uri, with the instance's hostname, as the client's
// valid post logout redirect URI; a hostname change moves it (and puts it
// back if it went missing), a failed one moves it back; a template
// without one leaves Keycloak's default (no attribute).
func TestPostLogoutRedirectURIRegistered(t *testing.T) {
	kc := kctest.New(t)
	f := newInstanceFixtureExtra(t, nil, keycloak.New(kc.HTTP.URL, "admin", "admin"),
		map[string][2]string{"cloud": {plCloudManifest, plCloudCompose}})
	f.h.SetAudit(&fakeAudit{})
	if err := f.h.CreateInstance("cloud", "cloud-b", map[string]string{"cloud": "files-b.example.org"}); err != nil {
		t.Fatal(err)
	}
	if err := f.h.Enable("cloud-b"); err != nil {
		t.Fatal(err)
	}
	if got := kc.ClientByClientID("cloud-b").Attributes["post.logout.redirect.uris"]; got != "https://files-b.example.org/login" {
		t.Errorf("after enable: %q", got)
	}
	// Removed in Keycloak meanwhile: the hostname change puts it back.
	kc.With(func() {
		for _, cl := range kc.Clients {
			if cl.ClientID == "cloud-b" {
				delete(cl.Attributes, "post.logout.redirect.uris")
			}
		}
	})
	if err := f.h.SetHosts("cloud-b", map[string]string{"cloud": "drive-b.example.org"}, directory.Human("alice")); err != nil {
		t.Fatal(err)
	}
	if got := kc.ClientByClientID("cloud-b").Attributes["post.logout.redirect.uris"]; got != "https://drive-b.example.org/login" {
		t.Errorf("after a hostname change: %q", got)
	}
	// A failure before the commit moves it back with the redirect URIs.
	envDir := filepath.Dir(f.h.envPath("cloud-b"))
	if err := os.Chmod(envDir, 0500); err != nil {
		t.Fatal(err)
	}
	err := f.h.SetHosts("cloud-b", map[string]string{"cloud": "third-b.example.org"}, directory.Human("alice"))
	os.Chmod(envDir, 0755)
	if statusOf(err) != 500 {
		t.Fatalf("file failure: %v", err)
	}
	if got := kc.ClientByClientID("cloud-b").Attributes["post.logout.redirect.uris"]; got != "https://drive-b.example.org/login" {
		t.Errorf("after a failed hostname change: %q", got)
	}
	// chat declares none: its client gets no post-logout attribute.
	if err := f.h.Enable("chat"); err != nil {
		t.Fatal(err)
	}
	if v, ok := kc.ClientByClientID("chat").Attributes["post.logout.redirect.uris"]; ok {
		t.Errorf("template without the field: %q", v)
	}
}
