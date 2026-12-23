package httpapi

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/portcullis/hub/internal/hub"
)

// TestWriteErrFieldErrorJSON: a refusal naming its field (contract §11.9,
// §13.12) answers JSON {error, field, code} with its status; the error
// text is the refusal's, unchanged, also when it was wrapped.
func TestWriteErrFieldErrorJSON(t *testing.T) {
	fe := &hub.FieldError{Status: http.StatusConflict, Field: "hosts.office", Code: "in_use", Msg: "hostname office.example.org (host router office) is already used by instance files-a"}
	for name, c := range map[string]struct {
		err  error
		want string
	}{
		"bare":    {fe, fe.Msg},
		"wrapped": {fmt.Errorf("creating: %w", fe), "creating: " + fe.Msg},
	} {
		w := httptest.NewRecorder()
		writeErr(w, c.err, http.StatusInternalServerError)
		if w.Code != http.StatusConflict {
			t.Errorf("%s: status %d", name, w.Code)
		}
		if ct := w.Header().Get("Content-Type"); ct != "application/json" {
			t.Errorf("%s: Content-Type %q", name, ct)
		}
		if ns := w.Header().Get("X-Content-Type-Options"); ns != "nosniff" {
			t.Errorf("%s: X-Content-Type-Options %q", name, ns)
		}
		var body map[string]any
		if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
			t.Fatalf("%s: body %q: %v", name, w.Body.String(), err)
		}
		if body["error"] != c.want || body["field"] != "hosts.office" || body["code"] != "in_use" || len(body) != 3 {
			t.Errorf("%s: body = %v", name, body)
		}
	}
	// The form as a whole: field "" is still answered.
	w := httptest.NewRecorder()
	writeErr(w, &hub.FieldError{Status: 409, Field: "", Code: "syncing", Msg: "the template changed while creating: try again"}, 500)
	var body map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil || w.Code != 409 {
		t.Fatalf("form-wide: %d %q", w.Code, w.Body.String())
	}
	if f, ok := body["field"]; !ok || f != "" || body["code"] != "syncing" {
		t.Errorf("form-wide body = %v", body)
	}
	// Other refusals keep their plain text answer.
	w = httptest.NewRecorder()
	writeErr(w, &hub.StatusError{Status: 400, Err: errors.New("plain refusal")}, 500)
	if w.Code != 400 || w.Header().Get("Content-Type") == "application/json" || w.Body.String() != "plain refusal\n" {
		t.Errorf("plain refusal: %d %q %q", w.Code, w.Header().Get("Content-Type"), w.Body.String())
	}
}

// TestOpErrorBodyHasHintAction: a failed lifecycle step's JSON body
// carries hint_action when its hint has one, and leaves it out otherwise
// (contract §11.7).
func TestOpErrorBodyHasHintAction(t *testing.T) {
	for _, c := range []struct {
		action string
		want   bool
	}{{hub.HintPorts, true}, {"", false}} {
		w := httptest.NewRecorder()
		rec := hub.OpRecord{Op: hub.OpEnable, Error: "compose up failed", Hint: "Host port 0.0.0.0:9980 …", HintAction: c.action}
		writeErr(w, &hub.OpError{Record: rec, Err: errors.New("x")}, 500)
		var body map[string]any
		if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
			t.Fatalf("%q: %v (%s)", c.action, err, w.Body.String())
		}
		got, has := body["hint_action"]
		if has != c.want || (c.want && got != c.action) || body["op"] != "enable" || body["hint"] == "" {
			t.Errorf("%q: body %v", c.action, body)
		}
	}
}
