package httpapi

import (
	"net/http/httptest"
	"testing"
	"testing/fstest"
)

// TestStaticContentTypes: both listeners serve their export's logo and
// favicon set at the root with its content type and nosniff, and the old
// /static/ copies are gone (the export's 404).
func TestStaticContentTypes(t *testing.T) {
	types := map[string]string{
		"favicon.svg":          "image/svg+xml",
		"mark.svg":             "image/svg+xml",
		"favicon.ico":          "image/x-icon",
		"apple-touch-icon.png": "image/png",
		"icon-192.png":         "image/png",
		"icon-512.png":         "image/png",
		"maskable-512.png":     "image/png",
		"site.webmanifest":     "application/manifest+json",
	}
	s, _, _ := newDirFixture(t, nil)
	fsys := nextUIDist()
	for _, app := range []string{"hub", "people"} {
		for name := range types {
			fsys["dist/"+app+"/"+name] = &fstest.MapFile{Data: []byte(app + " " + name)}
		}
	}
	s.uiFS = fsys
	h, err := s.Handler()
	if err != nil {
		t.Fatal(err)
	}
	p, err := s.PeopleHandler()
	if err != nil {
		t.Fatal(err)
	}
	hub, people := httptest.NewServer(h), httptest.NewServer(p)
	t.Cleanup(hub.Close)
	t.Cleanup(people.Close)
	for name, ct := range types {
		for _, l := range []struct {
			name, user string
			srv        *httptest.Server
		}{{"hub", "root", hub}, {"people", "bob", people}} {
			r, b := doAs(t, l.srv, l.user, "GET", "/"+name, "")
			if r.StatusCode != 200 || b != l.name+" "+name || r.Header.Get("Content-Type") != ct || r.Header.Get("X-Content-Type-Options") != "nosniff" {
				t.Errorf("%s /%s = %d %q %q nosniff %q, want 200 %q", l.name, name, r.StatusCode, b, r.Header.Get("Content-Type"), r.Header.Get("X-Content-Type-Options"), ct)
			}
			if r, _ := doAs(t, l.srv, l.user, "GET", "/static/"+name, ""); r.StatusCode != 404 {
				t.Errorf("%s /static/%s = %d, want 404", l.name, name, r.StatusCode)
			}
		}
	}
}
