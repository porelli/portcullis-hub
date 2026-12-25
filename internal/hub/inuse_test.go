package hub

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/state"
)

// checkInUse: err is a 409 whose text is today's exactly, that unwraps
// to ErrInUse (kind in_use) and names by as its users.
func checkInUse(t *testing.T, what string, err error, text string, by []InUseRef) {
	t.Helper()
	if err == nil {
		t.Fatalf("%s: no refusal", what)
	}
	if err.Error() != text {
		t.Errorf("%s text = %q\nwant        %q", what, err.Error(), text)
	}
	var se *StatusError
	if !errors.As(err, &se) || se.Status != http.StatusConflict {
		t.Errorf("%s status = %v", what, err)
	}
	if !errors.Is(err, ErrInUse) || KindOf(err) != KindInUse {
		t.Errorf("%s: not in_use (kind %q)", what, KindOf(err))
	}
	if got := InUseBy(err); !slices.Equal(got, by) {
		t.Errorf("%s by = %v, want %v", what, got, by)
	}
}

func inst(ids ...string) []InUseRef {
	out := make([]InUseRef, len(ids))
	for i, id := range ids {
		out[i] = InUseRef{Kind: "instance", ID: id}
	}
	return out
}

// TestInUseKeepsText (Plan 7.0 Task 1): every converted in-use refusal
// keeps today's text, is in_use and names its users.
func TestInUseKeepsText(t *testing.T) {
	ctx := context.Background()

	t.Run("template", func(t *testing.T) {
		f, _ := signInFixture(t)
		for k, id := range map[string]string{"hub": "strong", "people": "standard"} {
			if _, err := f.h.SetCoreTemplate(ctx, k, id, siAdmin); err != nil {
				t.Fatal(err)
			}
		}
		f.h.mu.Lock()
		f.h.st.Instances["jellyfin"] = state.Instance{ID: "jellyfin", Template: "jellyfin", SignInTemplate: "strong"}
		f.h.mu.Unlock()
		_, err := f.h.SetTemplateEnabled(ctx, "strong", false, siAdmin)
		checkInUse(t, "disable", err, `"Strong" is in use by Hub, jellyfin: pick another template there first`,
			[]InUseRef{{Kind: "core_page", ID: "hub"}, {Kind: "instance", ID: "jellyfin"}})
	})

	t.Run("folder", func(t *testing.T) {
		f, _, _ := folderFixture(t)
		createFolder(t, f, "photos", "/srv/photos")
		f.h.mu.Lock()
		s := f.h.st.Settings["immich"]
		s.Values = map[string]any{"library": "folder:photos/2024"}
		f.h.st.Settings["immich"] = s
		f.h.mu.Unlock()
		_, err := f.h.UpdateFolder(ctx, "photos", FolderInput{Name: "Folder photos", Path: "/srv/photos2"}, directory.Human("admin"))
		checkInUse(t, "path change", err, "shared folder photos is used by immich (library): its path can't change while it is used", inst("immich"))
		err = f.h.DeleteFolder("photos", directory.Human("admin"))
		checkInUse(t, "delete", err, "shared folder photos is used by immich (library): change those settings first", inst("immich"))
	})

	t.Run("domain", func(t *testing.T) {
		f, api, _ := newDomainsFixture(t)
		f.h.EnrollDomain(ctx, directory.Human("alice"), "team-b.example.net", "cloudflare", creds())
		api.set("team-b.example.net", true, time.Now().Add(60*24*time.Hour))
		f.h.RefreshDomains(ctx)
		for _, id := range []string{"nextcloud-family", "immich"} {
			if err := f.h.CreateInstance("grafana", id, map[string]string{"grafana": id + ".team-b.example.net"}); err != nil {
				t.Fatal(err)
			}
		}
		_, err := f.h.DeleteDomain(ctx, directory.Human("alice"), "team-b.example.net")
		checkInUse(t, "delete", err, "team-b.example.net is used by instance(s) immich, nextcloud-family: move their hostnames or delete them first", inst("immich", "nextcloud-family"))
	})

	t.Run("server", func(t *testing.T) {
		sf := newServersFixture(t)
		sf.enrol(t, "nas")
		sf.place("other", "nas")
		err := sf.h.RemoveServer(ctx, admin, "nas")
		checkInUse(t, "remove", err, "server NAS still has 1 instance(s): move, restore or forget them first", inst("other"))
	})

	t.Run("server during leave", func(t *testing.T) {
		sf := newServersFixture(t)
		sf.enrol(t, "nas")
		sf.agent.mu.Lock()
		sf.agent.onLeave = func() { sf.place("other", "nas") }
		sf.agent.mu.Unlock()
		err := sf.h.RemoveServer(ctx, admin, "nas")
		checkInUse(t, "remove", err, "server NAS still has 1 instance(s): move, restore or forget them first", inst("other"))
	})

	t.Run("provider", func(t *testing.T) {
		a := chatFixture23(t, nil)
		err := a.h.DeleteModelProvider("litellm", root)
		checkInUse(t, "delete", err, "model provider litellm is selected by ai-research: deselect it on their AI tab first", inst("ai-research"))
	})

	t.Run("host group", func(t *testing.T) {
		h := newBareHub(t)
		h.mu.Lock()
		h.st.SSH.HostGroups = map[string]state.SSHHostGroup{"lab": {}, "lab2": {}}
		h.st.SSH.Grants = []state.SSHGrant{{ID: "g1", HostGroup: "lab"}, {ID: "g2", HostGroup: "lab"}}
		h.st.SSH.Hosts = map[string]state.SSHHost{
			"web2": {HostGroups: []string{"lab2"}}, "web1": {HostGroups: []string{"lab2"}},
			"old": {HostGroups: []string{"lab2"}, Removed: true},
		}
		h.mu.Unlock()
		err := h.DeleteHostGroup(root, "lab")
		checkInUse(t, "grants", err, "grant g1 uses host group lab: delete it first", []InUseRef{{Kind: "grant", ID: "g1"}, {Kind: "grant", ID: "g2"}})
		err = h.DeleteHostGroup(root, "lab2")
		checkInUse(t, "hosts", err, "host web1 is in host group lab2: move it first", []InUseRef{{Kind: "host", ID: "web1"}, {Kind: "host", ID: "web2"}})
	})

	t.Run("source", func(t *testing.T) {
		w := wiredFix(t)
		w.h.mu.Lock()
		w.h.st.Sources = append(w.h.st.Sources, state.Source{Name: "local", URL: "https://example.org/a.git"})
		w.h.mu.Unlock()
		err := w.h.RemoveSource("local")
		checkInUse(t, "remove", err, mailProviderID+" is this server's mail provider: unwire it first (Settings → Mail)", inst(mailProviderID))
	})
}

// TestInUseHelpers: InUse's text is the format's alone, InUseBy reads
// through wrapping, and nothing else has users.
func TestInUseHelpers(t *testing.T) {
	err := InUse(http.StatusConflict, inst("a"), "%s is used by %s", "x", "a")
	if err.Error() != "x is used by a" {
		t.Errorf("text = %q", err.Error())
	}
	if got := InUseBy(withField(err, "server", CodeInUse)); !slices.Equal(got, inst("a")) {
		t.Errorf("wrapped by = %v", got)
	}
	if !errors.Is(withField(err, "server", CodeInUse), ErrInUse) {
		t.Error("a field refusal of it isn't in_use")
	}
	for _, e := range []error{nil, ErrInUse, statusErr(409, "x is used by a"), errors.New("in use")} {
		if got := InUseBy(e); got != nil {
			t.Errorf("InUseBy(%v) = %v", e, got)
		}
	}
	if InUseBy(InUse(409, nil, "x")) != nil {
		t.Error("no users: InUseBy isn't nil")
	}
}
