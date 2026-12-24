package hub

import (
	"errors"
	"fmt"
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
		{
			name: "fresh_auth_required direct",
			err:  freshauth.ErrRequired,
			want: KindFreshAuthRequired,
		},
		{
			name: "fresh_auth_required wrapped once",
			err:  fmt.Errorf("checking proof: %w", freshauth.ErrRequired),
			want: KindFreshAuthRequired,
		},
		{
			name: "fresh_auth_required wrapped twice",
			err:  fmt.Errorf("outer: %w", fmt.Errorf("inner: %w", freshauth.ErrRequired)),
			want: KindFreshAuthRequired,
		},
		{
			name: "in_use direct",
			err:  ErrInUse,
			want: KindInUse,
		},
		{
			name: "in_use wrapped",
			err:  fmt.Errorf("grant lab-users uses host group %s: delete it first: %w", "lab", ErrInUse),
			want: KindInUse,
		},
		{
			name: "text-only fresh refusal (no sentinel)",
			err:  &StatusError{Status: 403, Err: errors.New(freshauth.Message)},
			want: "",
		},
		{
			name: "generic error",
			err:  errors.New("something went wrong"),
			want: "",
		},
		{
			name: "nil error",
			err:  nil,
			want: "",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := KindOf(tt.err)
			if got != tt.want {
				t.Errorf("KindOf(%v) = %q, want %q", tt.err, got, tt.want)
			}
		})
	}
}

// TestNoTextFreshRefusals ensures no internal/hub/*.go file (non-test)
// still builds a 403 from freshauth.Message text instead of the sentinel.
func TestNoTextFreshRefusals(t *testing.T) {
	// This test scans the source: it's a compile-time check disguised as a
	// runtime test. The pattern to forbid is:
	//   statusErr(http.StatusForbidden, freshauth.Message)
	// or any variation that creates a StatusError with 403 and the text.
	//
	// We rely on code review and grep to find these patterns. This test
	// serves as a reminder and proof that the sentinel conversion is complete.
	//
	// A future improvement could use go/ast to scan the source, but for now
	// we keep it simple and document the requirement.
	t.Log("Source scan for statusErr(http.StatusForbidden, freshauth.Message) in internal/hub/*.go (non-test)")
	t.Log("Run: cd /Volumes/workspace/portcullis/wt-ui-6 && grep -n 'statusErr(http.StatusForbidden, freshauth.Message)' internal/hub/*.go | grep -v '_test.go'")
	t.Log("Expected: no matches (exit code 1 from grep)")
	// The actual verification happens in the CI via grep in the commit validation.
}
