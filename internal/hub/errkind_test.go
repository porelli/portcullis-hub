package hub

import (
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/portcullis/hub/internal/freshauth"
)

// TestKindOf verifies KindOf maps the error sentinels to their kinds and
// returns "" for text-only errors (proves the kind never comes from text).
func TestKindOf(t *testing.T) {
	tests := []struct {
		name string
		err  error
		want string
	}{
		{"fresh_auth_required direct", freshauth.ErrRequired, KindFreshAuthRequired},
		{"fresh_auth_required wrapped once", fmt.Errorf("checking proof: %w", freshauth.ErrRequired), KindFreshAuthRequired},
		{"fresh_auth_required wrapped twice", fmt.Errorf("outer: %w", fmt.Errorf("inner: %w", freshauth.ErrRequired)), KindFreshAuthRequired},
		{"fresh_auth_required the shared refusal", errFreshAuth, KindFreshAuthRequired},
		{"in_use direct", ErrInUse, KindInUse},
		{"in_use host group refusal", InUse(http.StatusConflict, []InUseRef{{Kind: "grant", ID: "lab-users"}}, "grant %s uses host group %s: delete it first", "lab-users", "lab"), KindInUse},
		{"last_admin_method direct", ErrLastAdminMethod, KindLastAdminMethod},
		{"last_admin_method wrapped", fmt.Errorf("x: %w", ErrLastAdminMethod), KindLastAdminMethod},
		{"text-only fresh refusal (no sentinel)", statusErr(http.StatusForbidden, "a fresh sign-in is required"), ""},
		{"text-only fresh refusal from Message", &StatusError{Status: 403, Err: errors.New(freshauth.Message)}, ""},
		{"text-only in use", statusErr(http.StatusConflict, "in use"), ""},
		{"generic error", errors.New("something went wrong"), ""},
		{"nil error", nil, ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := KindOf(tt.err); got != tt.want {
				t.Errorf("KindOf(%v) = %q, want %q", tt.err, got, tt.want)
			}
		})
	}
}

// TestKindTextsUnchanged: the sentinels keep the refusals' texts exactly.
func TestKindTextsUnchanged(t *testing.T) {
	if got := errFreshAuth.Error(); got != "a fresh sign-in is required" {
		t.Errorf("fresh refusal text = %q", got)
	}
	err := InUse(http.StatusConflict, nil, "grant %s uses host group %s: delete it first", "lab-users", "lab")
	if got := err.Error(); got != "grant lab-users uses host group lab: delete it first" {
		t.Errorf("in-use text = %q", got)
	}
	var se *StatusError
	if !errors.As(err, &se) || se.Status != http.StatusConflict {
		t.Errorf("in-use status = %v", err)
	}
}

// TestNoTextFreshRefusals scans internal/hub's non-test sources: no
// fresh-sign-in refusal is built from freshauth.Message's text (it must
// be freshauth.ErrRequired, so KindOf finds it).
func TestNoTextFreshRefusals(t *testing.T) {
	bad := regexp.MustCompile(`statusErr\(\s*(http\.StatusForbidden|403)\s*,\s*freshauth\.Message|errors\.New\(\s*freshauth\.Message\s*\)|fmt\.Errorf\(\s*freshauth\.Message`)
	files, err := filepath.Glob("*.go")
	if err != nil || len(files) == 0 {
		t.Fatalf("glob: %v (%d files)", err, len(files))
	}
	for _, f := range files {
		if strings.HasSuffix(f, "_test.go") {
			continue
		}
		b, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		for i, line := range strings.Split(string(b), "\n") {
			if bad.MatchString(line) {
				t.Errorf("%s:%d builds a fresh-sign-in refusal from text: %s", f, i+1, strings.TrimSpace(line))
			}
		}
	}
}
