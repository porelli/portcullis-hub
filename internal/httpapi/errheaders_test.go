package httpapi

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"gopkg.in/yaml.v3"

	"github.com/portcullis/hub/internal/domains"
	"github.com/portcullis/hub/internal/hub"
)

// fieldInUse is a 3c field refusal that is also an in-use refusal with
// its users (a test fake: errors.As finds either).
type fieldInUse struct {
	fe *hub.FieldError
	iu error
}

func (e *fieldInUse) Error() string   { return e.fe.Error() }
func (e *fieldInUse) Unwrap() []error { return []error{e.fe, e.iu} }

// TestErrorHeaders (Plan 7.0 Task 1, contract §5.1): an in_use refusal
// names its users in X-Portcullis-Error-By, only refs that pass the
// patterns, at most 20; the body and status stay; a 400 has neither
// header.
func TestErrorHeaders(t *testing.T) {
	t.Run("domain in use", func(t *testing.T) {
		// The instances env (multi templates) with the domains service.
		e := newInstEnv(t)
		secret := strings.Repeat("d", 40)
		fake, fsrv := newFakeDomainsService(t, secret)
		sf := filepath.Join(t.TempDir(), "api-secret")
		os.WriteFile(sf, []byte(secret+"\n"), 0600)
		e.s.Hub.SetDomainsAPI(domains.New(fsrv.URL, sf))
		mustDo(t, e.hub, "root", "POST", "/api/domains", enrollBody("team-b.example.net", dnsToken), 202)
		fake.mu.Lock()
		d := fake.list["team-b.example.net"]
		d["state"], d["records_ok"], d["cert_not_after"] = "active", true, time.Now().Add(60*24*time.Hour).UTC().Format(time.RFC3339)
		fake.mu.Unlock()
		if _, err := e.s.Hub.RefreshDomains(context.Background()); err != nil {
			t.Fatal(err)
		}
		for _, id := range []string{"nextcloud-family", "immich"} {
			if err := e.s.Hub.CreateInstance("grafana", id, map[string]string{"grafana": id + ".team-b.example.net"}); err != nil {
				t.Fatalf("create %s: %v", id, err)
			}
		}
		r, b := doAs(t, e.hub, "root", "DELETE", "/api/domains/team-b.example.net", "")
		// The body is the domains routes' JSON {error}, unchanged.
		if want := `{"error":"team-b.example.net is used by instance(s) immich, nextcloud-family: move their hostnames or delete them first"}`; r.StatusCode != 409 || strings.TrimSpace(b) != want {
			t.Errorf("delete = %d %q, want 409 %q", r.StatusCode, b, want)
		}
		if k, by := r.Header.Get(ErrorKindHeader), r.Header.Get(ErrorByHeader); k != "in_use" || by != "instance:immich,instance:nextcloud-family" {
			t.Errorf("headers kind %q by %q", k, by)
		}
	})

	t.Run("coded refusal", func(t *testing.T) {
		rec := httptest.NewRecorder()
		setErrorHeaders(rec, &hub.StatusError{Status: 409, Err: &hub.CodedError{Code: "target_admin", Msg: "administrators can't be signed in as"}})
		if got := rec.Header().Get(ErrorCodeHeader); got != "target_admin" {
			t.Errorf("code header = %q", got)
		}
		for _, bad := range []string{"a b", "", "Target", strings.Repeat("a", 33)} {
			rec := httptest.NewRecorder()
			setErrorHeaders(rec, &hub.CodedError{Code: bad, Msg: "x"})
			if _, ok := rec.Header()[ErrorCodeHeader]; ok {
				t.Errorf("code %q was written", bad)
			}
		}
	})

	t.Run("field refusal", func(t *testing.T) {
		fe := &hub.FieldError{Status: 409, Field: "server", Code: hub.CodeInUse, Msg: "nas still holds an earlier copy of x"}
		err := &fieldInUse{fe: fe, iu: hub.InUse(409, []hub.InUseRef{{Kind: "server", ID: "nas"}}, "nas still holds an earlier copy of x")}
		rec := httptest.NewRecorder()
		writeErr(rec, err, 500)
		if rec.Code != 409 || !strings.HasPrefix(rec.Header().Get("Content-Type"), "application/json") || !strings.Contains(rec.Body.String(), `"code":"in_use"`) {
			t.Errorf("field refusal = %d %q %q", rec.Code, rec.Header().Get("Content-Type"), rec.Body.String())
		}
		if k, by := rec.Header().Get(ErrorKindHeader), rec.Header().Get(ErrorByHeader); k != "in_use" || by != "server:nas" {
			t.Errorf("field refusal headers kind %q by %q", k, by)
		}
	})

	t.Run("refs filtered and capped", func(t *testing.T) {
		refs := []hub.InUseRef{{Kind: "instance", ID: "<b>"}, {Kind: "Bad Kind", ID: "x"}, {Kind: "instance", ID: ""}, {Kind: "instance", ID: strings.Repeat("a", 65)}, {Kind: "instance", ID: "a,b"}, {Kind: "instance", ID: "a:b"}}
		var want []string
		for i := range 25 {
			id := fmt.Sprintf("app-%02d", i)
			refs = append(refs, hub.InUseRef{Kind: "instance", ID: id})
			if i < 20 {
				want = append(want, "instance:"+id)
			}
		}
		for name, write := range map[string]func(http.ResponseWriter, error){
			"writeErr":        func(w http.ResponseWriter, err error) { writeErr(w, err, 500) },
			"writeAPIErr":     writeAPIErr,
			"writeAnyErr":     writeAnyErr,
			"writeDomainsErr": writeDomainsErr,
			"credentialErr":   func(w http.ResponseWriter, err error) { credentialErr(w, "alice", err) },
		} {
			rec := httptest.NewRecorder()
			write(rec, hub.InUse(409, refs, "in use"))
			if got := rec.Header().Get(ErrorByHeader); got != strings.Join(want, ",") {
				t.Errorf("%s by = %q", name, got)
			}
			if rec.Code != 409 || rec.Header().Get(ErrorKindHeader) != "in_use" {
				t.Errorf("%s = %d kind %q", name, rec.Code, rec.Header().Get(ErrorKindHeader))
			}
			// None valid: no By header, the kind still.
			rec = httptest.NewRecorder()
			write(rec, hub.InUse(409, refs[:6], "in use"))
			if _, ok := rec.Header()[ErrorByHeader]; ok || rec.Header().Get(ErrorKindHeader) != "in_use" {
				t.Errorf("%s with no valid ref: %v", name, rec.Header())
			}
		}
	})

	t.Run("header capped at 1600 characters", func(t *testing.T) {
		// 20 valid refs of the longest kind (20) and id (64): 1719
		// characters joined.
		const kind = "abcdefghij_klmnopqrs"
		var refs []hub.InUseRef
		var all []string
		for i := range 20 {
			id := fmt.Sprintf("%02d", i) + strings.Repeat("x", 62)
			refs = append(refs, hub.InUseRef{Kind: kind, ID: id})
			all = append(all, kind+":"+id)
		}
		rec := httptest.NewRecorder()
		setErrorHeaders(rec, hub.InUse(409, refs, "in use"))
		got := rec.Header().Get(ErrorByHeader)
		if got == "" || len(got) > 1600 {
			t.Fatalf("by is %d characters, want 1–1600", len(got))
		}
		kept := strings.Split(got, ",")
		if len(kept) >= len(all) {
			t.Errorf("kept %d refs of %d long ones (header %d characters)", len(kept), len(all), len(got))
		}
		for i, r := range kept {
			if r != all[i] {
				t.Errorf("ref %d = %q, want %q (a prefix, in order)", i, r, all[i])
			}
			kind, id, ok := strings.Cut(r, ":")
			if !ok || !errorByKind.MatchString(kind) || !errorByID.MatchString(id) {
				t.Errorf("ref %q is not valid", r)
			}
		}
	})

	t.Run("a 400 has neither", func(t *testing.T) {
		e := sshPeopleEnv(t)
		r, _ := doAs(t, e.hub, "root", "PUT", "/api/ssh/settings", `{`)
		if r.StatusCode != 400 || r.Header.Get(ErrorKindHeader) != "" || r.Header.Get(ErrorByHeader) != "" {
			t.Errorf("bad body = %d, kind %q by %q", r.StatusCode, r.Header.Get(ErrorKindHeader), r.Header.Get(ErrorByHeader))
		}
		for _, err := range []error{&hub.StatusError{Status: 400, Err: errors.New("bad")}, errors.New("plain")} {
			rec := httptest.NewRecorder()
			setErrorHeaders(rec, err)
			if len(rec.Header()) != 0 {
				t.Errorf("setErrorHeaders(%v) = %v", err, rec.Header())
			}
		}
	})
}

// TestOpenAPIErrorHeaders: every shared error response declares both
// refusal headers, and SignInMethodView matches its Go type.
func TestOpenAPIErrorHeaders(t *testing.T) {
	b, err := os.ReadFile(openAPIFile)
	if err != nil {
		t.Fatal(err)
	}
	var spec struct {
		Paths map[string]map[string]struct {
			Responses map[string]struct {
				Headers map[string]map[string]any `yaml:"headers"`
			} `yaml:"responses"`
		} `yaml:"paths"`
	}
	if err := yaml.Unmarshal(b, &spec); err != nil {
		t.Fatal(err)
	}
	n := 0
	for p, ops := range spec.Paths {
		for m, op := range ops {
			d, ok := op.Responses["default"]
			if !ok {
				continue
			}
			n++
			for _, h := range []string{ErrorKindHeader, ErrorByHeader} {
				if d.Headers[h]["$ref"] == nil {
					t.Errorf("%s %s: default response has no %s header", m, p, h)
				}
			}
		}
	}
	if n == 0 {
		t.Fatal("no default responses read")
	}
	checkSchema(t, loadOpenAPI(t), "SignInMethodView", map[string]any{"$ref": "#/components/schemas/SignInMethodView"}, reflect.TypeOf(hub.SignInMethodView{}))
}
