package httpapi

import (
	"encoding/json"
	"fmt"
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

// uiroutePath is the one file with an exemption: the literals inside its
// table's e(...) calls (the old-link regexes FromHash matches).
var uiroutePath = filepath.Join("internal", "uiroute", "uiroute.go")

// stringLit is n's value when n is a string literal.
func stringLit(n ast.Node) (string, bool) {
	lit, ok := n.(*ast.BasicLit)
	if !ok || lit.Kind != token.STRING {
		return "", false
	}
	s, err := strconv.Unquote(lit.Value)
	if err != nil {
		s = lit.Value
	}
	return s, true
}

// hashLinkProblems are f's old hash links: a string literal holding one
// (oldHashRe), or a concatenation that starts one — a binary + whose left
// operand is a literal "#" or ending in "/#" ("#" + page, base + "/#" + x).
// uiroute (rel = uiroutePath) exempts the literals of its e(...) calls.
func hashLinkProblems(fset *token.FileSet, f *ast.File, rel string) []string {
	exempt := map[ast.Node]bool{}
	if rel == uiroutePath {
		ast.Inspect(f, func(n ast.Node) bool {
			if c, ok := n.(*ast.CallExpr); ok {
				if id, ok := c.Fun.(*ast.Ident); ok && id.Name == "e" {
					for _, a := range c.Args {
						exempt[a] = true
					}
				}
			}
			return true
		})
	}
	var out []string
	ast.Inspect(f, func(n ast.Node) bool {
		if b, ok := n.(*ast.BinaryExpr); ok && b.Op == token.ADD {
			// The operand right before this +: a + b + c is (a + b) + c, so
			// it is the left side's last term.
			left := b.X
			for {
				lb, ok := left.(*ast.BinaryExpr)
				if !ok || lb.Op != token.ADD {
					break
				}
				left = lb.Y
			}
			if s, ok := stringLit(left); ok && (s == "#" || strings.HasSuffix(s, "/#")) {
				out = append(out, fmt.Sprintf("%s: %q + … builds an old hash link (build a uiroute.Link and its URL)", fset.Position(b.Pos()), s))
			}
		}
		s, ok := stringLit(n)
		if !ok || exempt[n] {
			return true
		}
		if m := oldHashRe.FindString(s); m != "" {
			out = append(out, fmt.Sprintf("%s: %q holds the old hash link %s (build a uiroute.Link and its URL)", fset.Position(n.Pos()), s, m))
		}
		return true
	})
	return out
}

// TestNoHashLinksScanCatches: the scan flags each shape an old link was
// built in (a literal, "#" + a part, base + "/#" + a part, the doctor's
// old "#" + prefix + id), and exempts only uiroute.go's table literals.
func TestNoHashLinksScanCatches(t *testing.T) {
	src := `package x
const linkAppsPrefix = "apps/"
var a = home + "#settings/ai"
func b(l Link) string { return "#" + l.Page }
func c(id string) string { return "#" + linkAppsPrefix + id }
func d(id string) string { return base + "/#" + id }
var t = []entry{e(` + "`^apps$`" + `, "/apps/")}
`
	fset := token.NewFileSet()
	f, err := parser.ParseFile(fset, "x.go", src, 0)
	if err != nil {
		t.Fatal(err)
	}
	if got := hashLinkProblems(fset, f, "internal/x/x.go"); len(got) != 4 {
		t.Errorf("elsewhere: %d problems, want 4 (a, b, c, d; e's regex has no '#'): %v", len(got), got)
	}
	src2 := `package uiroute
var table = []entry{e("#apps", "/apps/")}
var bad = "#doctor"
`
	f2, err := parser.ParseFile(fset, "uiroute.go", src2, 0)
	if err != nil {
		t.Fatal(err)
	}
	got := hashLinkProblems(fset, f2, uiroutePath)
	if len(got) != 1 || !strings.Contains(got[0], "#doctor") {
		t.Errorf("uiroute.go: %v, want only the literal outside e(...)", got)
	}
}

// TestNoHashLinksEmitted: no string literal of the Hub's Go code (internal/
// and cmd/, tests aside) holds an old hash link, and no concatenation
// starts one (hashLinkProblems). uiroute.go's table literals are the one
// exemption.
func TestNoHashLinksEmitted(t *testing.T) {
	files := 0
	for _, dir := range []string{"internal", "cmd"} {
		root := filepath.Join("..", "..", dir)
		err := filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
			if err != nil || d.IsDir() || !strings.HasSuffix(p, ".go") || strings.HasSuffix(p, "_test.go") {
				return err
			}
			rel, _ := filepath.Rel(filepath.Join("..", ".."), p)
			fset := token.NewFileSet()
			f, err := parser.ParseFile(fset, p, nil, parser.SkipObjectResolution)
			if err != nil {
				return err
			}
			files++
			for _, pr := range hashLinkProblems(fset, f, rel) {
				t.Error(pr)
			}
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
	if lan == nil || lan.Link == nil || lan.Link.Open.Route == "" {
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
