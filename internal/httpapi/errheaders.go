package httpapi

import (
	"net/http"
	"regexp"
	"strings"

	"github.com/portcullis/hub/internal/hub"
)

// ErrorKindHeader names a refusal's kind for the UI (contract §5.1).
const ErrorKindHeader = "X-Portcullis-Error-Kind"

// ErrorByHeader names an in_use refusal's users for the UI: "kind:id,
// kind:id" (contract §5.1).
const ErrorByHeader = "X-Portcullis-Error-By"

// The refs ErrorByHeader carries: a ref that fails either pattern is
// dropped, never written; at most maxErrorBy.
var (
	errorByKind = regexp.MustCompile(`^[a-z_]{1,20}$`)
	errorByID   = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`)
)

const maxErrorBy = 20

// ErrorCodeHeader names a refusal's machine code for the UI (hub.CodeOf,
// contract §5.1): written only when the code matches errorCode.
const ErrorCodeHeader = "X-Portcullis-Error-Code"

var errorCode = regexp.MustCompile(`^[a-z_]{1,32}$`)

// maxErrorByLen is the longest ErrorByHeader written: refs stop (in
// order) before the joined value would pass it — the client drops a
// longer header whole.
const maxErrorByLen = 1600

// setErrorHeaders is the one place the refusal headers are written:
// ErrorKindHeader when err has a kind (hub.KindOf, never from the text),
// ErrorByHeader when its in-use refusal names valid users
// (hub.InUseBy). Call it before writing the status.
func setErrorHeaders(w http.ResponseWriter, err error) {
	if kind := hub.KindOf(err); kind != "" {
		w.Header().Set(ErrorKindHeader, kind)
	}
	if code := hub.CodeOf(err); errorCode.MatchString(code) {
		w.Header().Set(ErrorCodeHeader, code)
	}
	var refs []string
	n := 0 // the joined length so far
	for _, r := range hub.InUseBy(err) {
		if len(refs) == maxErrorBy {
			break
		}
		if !errorByKind.MatchString(r.Kind) || !errorByID.MatchString(r.ID) {
			continue
		}
		ref := r.Kind + ":" + r.ID
		next := n + len(ref)
		if len(refs) > 0 {
			next++ // the comma
		}
		if next > maxErrorByLen {
			break // the client drops a longer header whole
		}
		refs, n = append(refs, ref), next
	}
	if len(refs) > 0 {
		w.Header().Set(ErrorByHeader, strings.Join(refs, ","))
	}
}
