package httpapi

import (
	"encoding/json"
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/hub"
)

// Plan 11 (the Next.js UI cutover): the Hub hands out new-UI links only
// (uiroute.Link.URL); the old hashes live on in legacy.json, the redirect
// table, checked against the frozen list legacy-emitted.json.

// oldHashRe is an old-UI hash link in a string: one of the old pages' or
// tabs' names right after a '#'.
var oldHashRe = regexp.MustCompile(`#(apps|updates|backups|doctor|usage|live|access|settings|audit|marketplace|invite|people|users|groups|myapps|org|setup|ssh)\b`)

// TestNoHashLinksEmitted: no string literal of the Hub's Go code (internal/
// and cmd/, tests aside) holds an old hash link. uiroute.go's table of
// old-link regexes is the one exemption, by path.
func TestNoHashLinksEmitted(t *testing.T) {
	exempt := map[string]bool{filepath.Join("internal", "uiroute", "uiroute.go"): true}
	files := 0
	for _, dir := range []string{"internal", "cmd"} {
		root := filepath.Join("..", "..", dir)
		err := filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
			if err != nil || d.IsDir() || !strings.HasSuffix(p, ".go") || strings.HasSuffix(p, "_test.go") {
				return err
			}
			rel, _ := filepath.Rel(filepath.Join("..", ".."), p)
			if exempt[rel] {
				return nil
			}
			fset := token.NewFileSet()
			f, err := parser.ParseFile(fset, p, nil, parser.SkipObjectResolution)
			if err != nil {
				return err
			}
			files++
			ast.Inspect(f, func(n ast.Node) bool {
				lit, ok := n.(*ast.BasicLit)
				if !ok || lit.Kind != token.STRING {
					return true
				}
				s, err := strconv.Unquote(lit.Value)
				if err != nil {
					s = lit.Value
				}
				if m := oldHashRe.FindString(s); m != "" {
					t.Errorf("%s: %s holds the old hash link %s (build a uiroute.Link and its URL)", fset.Position(lit.Pos()), lit.Value, m)
				}
				return true
			})
			return nil
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	if files < 100 {
		t.Fatalf("only %d Go files scanned", files)
	}
}

// TestDoctorAndLiveCarryNoHash: GET /api/doctor (a linked finding) and
// GET /api/live (a running shared-folder op) answer no old hash: a link
// is its new-UI route (open) only.
func TestDoctorAndLiveCarryNoHash(t *testing.T) {
	e := newFolderEnv(t, true)
	doc := mustDo(t, e.hub, "root", "GET", "/api/doctor", "", 200)
	lan := findingOf(report(t, e), "lan_only_exposed")
	if lan == nil || lan.Link == nil || lan.Link.Open == nil {
		t.Fatalf("no linked lan_only_exposed finding: %+v", lan)
	}
	if strings.Contains(doc, `"#`) || strings.Contains(doc, `"hash":`) {
		t.Errorf("GET /api/doctor holds an old hash: %s", doc)
	}
	e.s.Hub.PutOpForTest("_folder.x", hub.OpRecord{Op: hub.OpFolderAssign, OpID: "op1", Running: true, At: time.Now().Add(-time.Minute)})
	live := mustDo(t, e.hub, "root", "GET", "/api/live", "", 200)
	if strings.Contains(live, `"#`) || strings.Contains(live, `"link":`) {
		t.Errorf("GET /api/live holds an old hash: %s", live)
	}
	var v struct {
		Ops []struct {
			Key  string          `json:"key"`
			Open json.RawMessage `json:"open"`
		} `json:"ops"`
	}
	if err := json.Unmarshal([]byte(live), &v); err != nil {
		t.Fatal(err)
	}
	found := false
	for _, o := range v.Ops {
		if o.Key == "_folder.x" {
			found = true
			if want := `{"route":"/settings/","params":{"section":"storage"},"label":"Open"}`; string(o.Open) != want {
				t.Errorf("_folder.x open = %s, want %s", o.Open, want)
			}
		}
	}
	if !found {
		t.Errorf("no _folder.x op in %s", live)
	}
}
