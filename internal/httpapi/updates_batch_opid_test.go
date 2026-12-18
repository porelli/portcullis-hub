package httpapi

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"github.com/portcullis/hub/internal/hub"
)

// TestUpdatesBatchStepOpID: GET /api/updates carries each per-app batch
// step's op_id (contract §11.7 update_batch / db_upgrade_batch: "each
// per-app step carries op_id once that app's op is accepted"), and none
// on a step without one; admins only, as the rest of the route.
func TestUpdatesBatchStepOpID(t *testing.T) {
	rec := `{"op":"update_batch","op_id":"aaaaaaaaaaaaaaaa","ok":true,"at":"2026-12-18T03:41:00Z","actor":"",
"result":{"updated":"secretapp","failed":"","skipped":"gone"},
"steps":[{"key":"instance:secretapp","label":"Updating secretapp","state":"done","detail":"updated (minor)","op_id":"0123456789abcdef"},
{"key":"instance:gone","label":"Updating gone","state":"done","detail":"skipped: unknown"}]}`
	e := newToolEnvWith(t, mcpEnvOpts{cfg: func(c *hub.Config) {
		dir := filepath.Join(c.DataDir, "ops")
		if err := os.MkdirAll(dir, 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "_updates.json"), []byte(rec), 0o600); err != nil {
			t.Fatal(err)
		}
	}})
	code, b := e.do(t, "root", "GET", "/api/updates", "")
	if code != 200 {
		t.Fatalf("list: %d %s", code, b)
	}
	var got struct {
		Batch struct {
			Op    string            `json:"op"`
			Steps []json.RawMessage `json:"steps"`
		} `json:"batch"`
	}
	if err := json.Unmarshal([]byte(b), &got); err != nil {
		t.Fatal(err)
	}
	if got.Batch.Op != "update_batch" || len(got.Batch.Steps) != 2 {
		t.Fatalf("batch %s", b)
	}
	var linked, none map[string]any
	_ = json.Unmarshal(got.Batch.Steps[0], &linked)
	_ = json.Unmarshal(got.Batch.Steps[1], &none)
	if linked["op_id"] != "0123456789abcdef" {
		t.Errorf("linked step %s", got.Batch.Steps[0])
	}
	if _, ok := none["op_id"]; ok {
		t.Errorf("a step without an op carries op_id: %s", got.Batch.Steps[1])
	}
	if code, _ := e.do(t, "alice", "GET", "/api/updates", ""); code != 403 {
		t.Errorf("delegate: %d", code)
	}
}
