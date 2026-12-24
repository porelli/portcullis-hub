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

// setErrorHeaders is the one place the refusal headers are written:
// ErrorKindHeader when err has a kind (hub.KindOf, never from the text),
// ErrorByHeader when its in-use refusal names valid users
// (hub.InUseBy). Call it before writing the status.
func setErrorHeaders(w http.ResponseWriter, err error) {
	if kind := hub.KindOf(err); kind != "" {
		w.Header().Set(ErrorKindHeader, kind)
	}
	var refs []string
	for _, r := range hub.InUseBy(err) {
		if len(refs) == maxErrorBy {
			break
		}
		if errorByKind.MatchString(r.Kind) && errorByID.MatchString(r.ID) {
			refs = append(refs, r.Kind+":"+r.ID)
		}
	}
	if len(refs) > 0 {
		w.Header().Set(ErrorByHeader, strings.Join(refs, ","))
	}
}
