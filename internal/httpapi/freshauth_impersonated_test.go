package httpapi

import (
	"context"
	"io/fs"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/freshauth"
	"github.com/portcullis/hub/internal/hub"
	"github.com/portcullis/hub/internal/invite"
	"github.com/portcullis/hub/internal/signin"
)

// impFreshAuth answers every proof as a strong sign-in for the caller
// whose ID token carries pc_imp: a session as someone else
// (freshauth.Result.Impersonated), the request itself without the
// impersonation header (a forged request past RefuseWhileImpersonated).
type impFreshAuth struct{ fakeFreshAuth }

func (f *impFreshAuth) Verify(_ context.Context, _ freshauth.Proof, user string) (*freshauth.Result, error) {
	f.calls.Add(1)
	return &freshauth.Result{User: user, AuthTime: time.Now(), Method: "security_key", Impersonated: true}, nil
}

// countingCerts counts enroll's browser-certificate creations.
type countingCerts struct {
	*signInCertActions
	browser atomic.Int32
}

func (c *countingCerts) CreateBrowserCertificate(ctx context.Context, r invite.BrowserCertRequest) (*invite.BrowserCert, error) {
	c.browser.Add(1)
	return c.signInCertActions.CreateBrowserCertificate(ctx, r)
}

// countingPasswords counts own-password sets.
type countingPasswords struct {
	hub.OwnPasswords
	sets atomic.Int32
}

func (p *countingPasswords) SetOwnPassword(ctx context.Context, a directory.Actor, password string) (*directory.Result, error) {
	p.sets.Add(1)
	return p.OwnPasswords.SetOwnPassword(ctx, a, password)
}

// impRoute is one route that takes a fresh-sign-in proof: its env
// (srv, the caller, the request, extra headers), how many changes the
// Hub's fakes have recorded so far, the status an ordinary proof gets,
// and the swap of the listener's verifier.
type impRoute struct {
	srv          *httptest.Server
	user         string
	method, path string
	body         string
	hdr          map[string]string
	changes      func() int
	okStatus     int
	setFA        func(hub.FreshAuth)
}

// TestFreshAuthImpersonatedEveryRoute (Plan 9.0 Task 1, Review Focus 4):
// on every people route that takes a fresh-sign-in proof, a request
// without the impersonation header whose proof's ID token carries pc_imp
// is 403 with X-Portcullis-Error-Kind: impersonating and changes nothing;
// the same request with an ordinary proof then succeeds (so the refusal
// is the proof check's, not an earlier one). The VPN page's add and renew
// need the built-in VPN running, which only the hub package's fixture
// has: TestFreshAuthRefusesImpersonatedProof proves them there, through
// the same checkFreshAuthOn, and their handler answers with mySignInErr
// as the Sign-in routes below do.
func TestFreshAuthImpersonatedEveryRoute(t *testing.T) {
	const proof = `"code":"c","code_verifier":"v","nonce":"n"`
	routes := map[string]func(t *testing.T) impRoute{
		"browser certificate": func(t *testing.T) impRoute {
			e, ca := signInEnv(t)
			cc := &countingCerts{signInCertActions: ca}
			e.s.Hub.SetCertActions(cc)
			return impRoute{srv: e.ppl, user: "alice", method: "POST", path: "/api/me/signin/browser-certificates",
				body: `{"days":30,` + proof + `}`, okStatus: 200,
				changes: func() int { return int(cc.browser.Load()) },
				setFA:   func(f hub.FreshAuth) { e.s.Hub.SetFreshAuth(hub.ListenerPeople, f) }}
		},
		"password": func(t *testing.T) impRoute {
			e, _ := signInEnv(t)
			op := &countingPasswords{OwnPasswords: e.s.Directory}
			e.s.Hub.SetOwnPasswords(op)
			if _, err := e.s.Hub.SetMethod(context.Background(), signin.Password, true, directory.Human("root")); err != nil && !strings.Contains(err.Error(), "already") {
				t.Fatal(err)
			}
			return impRoute{srv: e.ppl, user: "alice", method: "PUT", path: "/api/me/signin/password",
				body: `{"password":"violet-harbour-lantern-47",` + proof + `}`, okStatus: 204,
				changes: func() int { return int(op.sets.Load()) },
				setFA:   func(f hub.FreshAuth) { e.s.Hub.SetFreshAuth(hub.ListenerPeople, f) }}
		},
		"YubiKey certificate": func(t *testing.T) impRoute {
			e := newHelpEnv(t)
			return impRoute{srv: e.people, user: "root", method: "POST", path: "/api/directory/users/alice/certificates",
				body: `{"csr":"CSR",` + proof + `}`, okStatus: 200,
				changes: func() int { e.ca.mu.Lock(); defer e.ca.mu.Unlock(); return len(e.ca.issues) },
				setFA:   func(f hub.FreshAuth) { e.s.Hub.SetFreshAuth(hub.ListenerPeople, f) }}
		},
		"mail password": func(t *testing.T) impRoute {
			e, mc := mailEnv(t)
			return impRoute{srv: e.ppl, user: "alice", method: "POST", path: "/api/me/mail/passwords",
				body: `{"label":"iPhone","expiry":"90d",` + proof + `}`, okStatus: 201,
				changes: func() int { return len(mc.Created) },
				setFA:   func(f hub.FreshAuth) { e.s.Hub.SetFreshAuth(hub.ListenerPeople, f) }}
		},
		"app credential": func(t *testing.T) impRoute {
			e := newCredEnv(t)
			return impRoute{srv: e.ppl, user: "alice", method: "POST", path: "/api/me/apps/smbfixture/credentials/share_password",
				body: `{` + proof + `}`, okStatus: 200,
				changes: func() int { return countFiles(t, e.secrets) },
				setFA:   func(f hub.FreshAuth) { e.s.Hub.SetFreshAuth(hub.ListenerPeople, f) }}
		},
		"sign in as": func(t *testing.T) impRoute {
			e := newImpEnv(t)
			return impRoute{srv: e.people, user: "root", method: "POST", path: "/api/directory/users/alice/impersonation",
				body: startBody, hdr: map[string]string{"X-Forwarded-Access-Token": testJWT(`{"sid":"sid-root"}`)}, okStatus: 200,
				changes: func() int { return len(e.s.Hub.Impersonations().Running) },
				setFA:   func(f hub.FreshAuth) { e.s.Hub.SetFreshAuth(hub.ListenerPeople, f) }}
		},
	}
	for name, mk := range routes {
		t.Run(name, func(t *testing.T) {
			rt := mk(t)
			before := rt.changes()
			fa := &impFreshAuth{}
			rt.setFA(fa)
			r, b := doH(t, rt.srv, rt.user, rt.method, rt.path, rt.body, rt.hdr)
			if r.StatusCode != 403 || r.Header.Get(ErrorKindHeader) != hub.KindImpersonating {
				t.Fatalf("impersonated proof = %d kind %q %s, want 403 kind %q", r.StatusCode, r.Header.Get(ErrorKindHeader), b, hub.KindImpersonating)
			}
			if fa.calls.Load() != 1 {
				t.Errorf("the proof was checked %d times, want 1 (the refusal must be the proof check's)", fa.calls.Load())
			}
			if strings.Contains(b, `"c"`) || strings.Contains(b, "code_verifier") {
				t.Errorf("the refusal echoes the proof: %s", b)
			}
			if after := rt.changes(); after != before {
				t.Errorf("the Hub changed something: %d → %d", before, after)
			}
			// The same request with an ordinary proof goes through.
			rt.setFA(&fakeFreshAuth{})
			if r, b := doH(t, rt.srv, rt.user, rt.method, rt.path, rt.body, rt.hdr); r.StatusCode != rt.okStatus || r.Header.Get(ErrorKindHeader) != "" {
				t.Errorf("ordinary proof = %d kind %q %s, want %d", r.StatusCode, r.Header.Get(ErrorKindHeader), b, rt.okStatus)
			}
			if after := rt.changes(); after == before {
				t.Error("the ordinary proof changed nothing: the route's change counter is blind")
			}
		})
	}
}

// countFiles is the number of regular files under dir.
func countFiles(t *testing.T, dir string) int {
	t.Helper()
	n := 0
	err := filepath.WalkDir(dir, func(_ string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.Type().IsRegular() {
			n++
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return n
}
