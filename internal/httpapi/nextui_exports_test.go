package httpapi

import (
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"strings"
	"testing"

	"github.com/portcullis/hub/ui"
)

// hubOnlyAPIRoots are API paths only the Hub's pages call.
var hubOnlyAPIRoots = []string{
	"/api/templates", "/api/instances", "/api/backups", "/api/doctor", "/api/settings", "/api/domains",
	"/api/updates", "/api/servers", "/api/mail/status", "/api/ssh/grants",
}

// sharedExportFile reports whether every export may have a file of this
// name (outside _next/): Next's own pages and data, the confirm page and
// the scripts copy-exports adds, and the logo set (each app's own
// site.webmanifest; the images are the same bytes, pinned by check-dist).
func sharedExportFile(f string) bool {
	switch f {
	case "404.html", "csp.json", "theme-init.js", "freshauth-callback.js", "index.html", "index.txt":
		return true
	case "favicon.svg", "favicon.ico", "apple-touch-icon.png", "icon-192.png", "icon-512.png", "maskable-512.png",
		"mark.svg", "site.webmanifest":
		return true
	}
	for _, p := range []string{"404/", "_not-found/", "confirm/", "__next."} {
		if strings.HasPrefix(f, p) {
			return true
		}
	}
	return false
}

// exportFiles are app's built files and their reader; it skips the test
// without a build (fails under PORTCULLIS_UI_REQUIRE=1).
func exportFiles(t *testing.T, app ui.App) ([]string, func(string) string) {
	t.Helper()
	list, err := ui.Files(app)
	if err != nil || !slices.Contains(list, "index.html") {
		if testing.Short() || os.Getenv("PORTCULLIS_UI_REQUIRE") != "1" {
			t.Skip("run make ui")
		}
		t.Fatalf("dist/%s/index.html missing (PORTCULLIS_UI_REQUIRE=1): %v", app, err)
	}
	h, err := ui.Handler(app, ui.Options{})
	if err != nil {
		t.Fatal(err)
	}
	return list, func(f string) string {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/"+f, nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("%s: GET /%s = %d", app, f, rec.Code)
		}
		return rec.Body.String()
	}
}

// TestPeopleExportHasNoHubPages (Next.js UI Plan 11 Task 1, M1): the
// built people and vpn exports, which the people listener serves, have no
// page of the Hub's export and no script calling a Hub-only API.
func TestPeopleExportHasNoHubPages(t *testing.T) {
	hubFiles, hubRead := exportFiles(t, ui.Hub)
	// The roots are really in the Hub's scripts, so the search below means something.
	var hubScripts strings.Builder
	for _, f := range hubFiles {
		if strings.HasPrefix(f, "_next/") && strings.HasSuffix(f, ".js") {
			hubScripts.WriteString(hubRead(f))
		}
	}
	for _, root := range hubOnlyAPIRoots {
		if !strings.Contains(hubScripts.String(), root) {
			t.Errorf("no Hub script holds %s: the list is stale", root)
		}
	}
	for _, app := range []ui.App{ui.People, ui.VPN} {
		list, read := exportFiles(t, app)
		scripts := 0
		for _, f := range list {
			if !strings.HasPrefix(f, "_next/") {
				if slices.Contains(hubFiles, f) && !sharedExportFile(f) {
					t.Errorf("%s has the Hub's %s", app, f)
				}
				continue
			}
			if !strings.HasSuffix(f, ".js") {
				continue
			}
			scripts++
			src := read(f)
			for _, root := range hubOnlyAPIRoots {
				if strings.Contains(src, root) {
					t.Errorf("%s/%s calls the Hub-only %s", app, f, root)
				}
			}
		}
		if scripts == 0 {
			t.Errorf("%s has no scripts", app)
		}
	}
}
