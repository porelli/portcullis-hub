package hub

import (
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/docker"
	"github.com/portcullis/hub/internal/state"
	"github.com/portcullis/hub/internal/templates"
)

// refusalRow is one refusal, the field and code it names (§11.9, §13)
// and its message, unchanged from before the refusals named a field.
type refusalRow struct {
	name        string
	err         error
	field, code string
	msg         string
}

// A Files app: an office host router, a fixed setup choice (data) and
// an option that isn't a setup choice (profile).
const filesManifest = `name: Files
category: storage
instances: multi
ai: {unsupported: "test fixture"}
auth:
  method: forward-auth
  group_access: true
  access_group: users_files
  admin_group: admin_files
settings:
  options:
    - key: data
      label: Data store
      type: enum
      scope: instance
      options:
        - {value: local, label: Local disk}
        - {value: nas, label: NAS}
      default: local
      setup: true
      fixed_after_start: true
    - key: profile
      label: Profile
      type: string
      scope: instance
`

const filesCompose = "services:\n" +
	"  app:\n" +
	"    image: example.org/files:1\n" +
	"    environment:\n" +
	"      DATA: ${DATA:-local}\n" +
	"      PROFILE: ${PROFILE:-}\n" +
	"    labels:\n" +
	"      traefik.http.routers.office.rule: Host(`${PORTCULLIS_HOST_OFFICE:-office.portcullis.local}`)\n"

// setupRefusals are the create refusals of the old setupErrorField's
// patterns (web/index.html), each from a real create.
func setupRefusals(t *testing.T) []refusalRow {
	t.Helper()
	f := newInstanceFixtureExtra(t, nil, nil, map[string][2]string{"files": {filesManifest, filesCompose}})
	if f.h.Template("files") == nil {
		t.Fatal("files template refused (see the log)")
	}
	f.h.SetAudit(&fakeAudit{})
	f.h.SetGroups(&fakeGroups{existing: map[string]bool{"team": true}})
	simulateCompose(f, 999)
	create := func(req CreateRequest) error {
		if req.Template == "" {
			req.Template = "files"
		}
		_, err := f.h.CreateInstanceAs(req, root)
		return err
	}
	if err := create(CreateRequest{ID: "files-a", Label: "A", Hosts: map[string]string{"office": "office-a.example.org"}}); err != nil {
		t.Fatal(err)
	}
	// The default instance's fixed choice was stored at its first start
	// (its entry gone): a create over it can't change it.
	at := time.Now().UTC()
	f.h.mu.Lock()
	f.h.st.Settings["files"] = state.InstanceSettings{Values: map[string]any{"data": "local"}, Types: map[string]string{"data": templates.TypeEnum}, FirstStartedAt: &at, FixedKeys: []string{"data"}}
	f.h.mu.Unlock()
	race := CreateRequest{ID: "files-race", Label: "Race", Setup: setupOf("data", `"nas"`)}
	race.recheck = func() error { f.h.Discover(); return nil }
	return []refusalRow{
		{"instance exists", create(CreateRequest{ID: "files-a", Label: "Again"}), "id", CodeTaken,
			"instance files-a already exists"},
		{"hostname of another app", create(CreateRequest{ID: "files-b", Label: "B", Hosts: map[string]string{"office": "office-a.example.org"}}), "hosts.office", CodeInUse,
			"hostname office-a.example.org (host router office) is already used by instance files-a"},
		{"unknown group", create(CreateRequest{ID: "files-c", Label: "C", Groups: GroupChoice{Mode: GroupsExisting, Users: "ghost", Admins: "lldap_admin"}}), "groups.users", CodeUnknown,
			"unknown group ghost"},
		{"not a setup choice", create(CreateRequest{ID: "files-d", Label: "D", Setup: setupOf("profile", `"x"`)}), "setup.profile", CodeNotAllowed,
			"setup: profile is not a setup option of template files"},
		{"fixed choice", create(CreateRequest{ID: "files", Label: "Files", Setup: setupOf("data", `"nas"`)}), "setup.data", CodeFixed,
			"Data store is fixed after the first start: changing it would mean moving the data (create a new instance and restore a backup into it)"},
		{"label", create(CreateRequest{ID: "files-e", Label: ""}), "label", CodeRequired,
			"a label is required (1–64 characters)"},
		{"template source syncing", create(race), "", CodeSyncing,
			"the template changed while creating: try again"},
	}
}

// TestSetupRefusalsNameTheirField: every create refusal the old UI
// placed by its message names that field and its code.
func TestSetupRefusalsNameTheirField(t *testing.T) {
	checkFields(t, setupRefusals(t))
}

// settingsRefusals are settings save refusals, each from a real save.
func settingsRefusals(t *testing.T) []refusalRow {
	t.Helper()
	// privapp with role named admin_role and libraries named quota.
	f, _, people := privFixture(t)
	m := string(mustRead(t, filepath.Join("testdata", "settings", "privapp", "manifest.yaml")))
	m = strings.Replace(m, "    - key: role\n", "    - key: admin_role\n", 1)
	m = strings.Replace(m, "    - key: libraries\n", "    - key: quota\n", 1)
	writeFile(t, filepath.Join(f.src, "privapp", "manifest.yaml"), m)
	f.h.Discover()
	if nt := f.h.Template("privapp"); nt == nil || optionByKey(nt, "quota") == nil || optionByKey(nt, "admin_role") == nil {
		t.Fatal("renamed privapp not loaded")
	}
	people.addGroup("family_kids", "alice")
	people.set(func(p *fakePeople) { p.privilege["family_kids"] = "its rule uses fields delegates can edit: age" })
	save := func(u SettingsUpdate) error {
		_, err := f.h.SaveSettings("privapp", u, directory.Human("root"))
		return err
	}
	bad := "Bad Id!"

	// The SMB fixture: a shares records option and an SMB port.
	c := credSvcFixture(t)
	res, err := saveShares(c.f, []RecordItemInput{item("", "name", "Family"), item("", "name", "Scans")})
	if err != nil {
		t.Fatal(err)
	}
	ids := res.Records["shares"].IDs
	return []refusalRow{
		{"a value", save(SettingsUpdate{Values: vals("banner", 42)}), "settings.banner", CodeInvalid,
			"setting banner: want a string, not json.Number"},
		{"an unknown setting", save(SettingsUpdate{Values: vals("nope", "x")}), "settings.nope", CodeUnknown,
			`unknown setting "nope"`},
		{"a stale group", save(SettingsUpdate{Groups: map[string][]GroupValueInput{"quota": rows("guests", []string{"/a"})}}), "settings.quota.group.guests", CodeUnknown,
			"setting quota: group guests doesn't exist"},
		{"a privileged group", save(SettingsUpdate{Person: map[string]PersonChange{"admin_role": {Default: raw("user"), Rows: rows("family_kids", "admin")}}}), "settings.admin_role.group.family_kids", CodePrivileged,
			"setting admin_role: group family_kids can't grant a privileged value: its rule uses fields delegates can edit: age"},
		{"the sign-in template pick", save(SettingsUpdate{SignInTemplate: &bad}), "sign_in_template", CodeInvalid,
			`sign-in template "Bad Id!": not a template id`},
		{"a record field", func() error {
			_, err := saveShares(c.f, []RecordItemInput{item(ids[0], "name", "Family"), item(ids[1], "name", "family")})
			return err
		}(), "settings.shares.record." + ids[1] + ".name", CodeTaken,
			"Share 2 (family): Share name: already used by share 1 (Family)"},
		{"a port", func() error {
			_, err := c.f.h.SaveSettings(smbID, SettingsUpdate{Ports: map[string]string{"SMB": "70000"}}, directory.Human("root"))
			return err
		}(), "ports.SMB", CodeInvalid,
			"port SMB must be 1-65535"},
	}
}

// TestSettingsRefusalsNameTheirField: settings refusals name the
// option, its group row, its record field, the pick or the port.
func TestSettingsRefusalsNameTheirField(t *testing.T) {
	checkFields(t, settingsRefusals(t))
}

func checkFields(t *testing.T, rows []refusalRow) {
	t.Helper()
	for _, r := range rows {
		if r.err == nil {
			t.Errorf("%s: no refusal", r.name)
			continue
		}
		var fe *FieldError
		if !errors.As(r.err, &fe) {
			t.Errorf("%s: %v (%T) names no field, want %q/%s", r.name, r.err, r.err, r.field, r.code)
			continue
		}
		if fe.Field != r.field || fe.Code != r.code {
			t.Errorf("%s: field %q code %s, want %q/%s (%v)", r.name, fe.Field, fe.Code, r.field, r.code, r.err)
		}
	}
}

// TestFieldErrorKeepsMessage: Error() is today's text for every row
// (the CLI and MCP tools show it), the status is kept, a wrapped
// FieldError is still found, and an engine refusal stays a plain 503.
func TestFieldErrorKeepsMessage(t *testing.T) {
	for _, r := range append(setupRefusals(t), settingsRefusals(t)...) {
		if r.err == nil || r.err.Error() != r.msg {
			t.Errorf("%s: message %v, want %q", r.name, r.err, r.msg)
		}
	}
	err := fieldErr(409, "id", CodeTaken, "instance %s already exists", "a")
	if err.Error() != "instance a already exists" || statusOf(err) != 409 || errStatus(err) != 409 {
		t.Errorf("fieldErr = %v (status %d)", err, statusOf(err))
	}
	var hs interface{ HTTPStatus() int }
	if !errors.As(err, &hs) || hs.HTTPStatus() != 409 {
		t.Errorf("HTTPStatus = %v", hs)
	}
	wrapped := fmt.Errorf("creating: %w", err)
	if f, c := fieldOf(wrapped); f != "id" || c != CodeTaken {
		t.Errorf("wrapped: %q/%s", f, c)
	}
	refused := fieldErr(409, "id", CodeTaken, "check: %v", fmt.Errorf("x: %w", docker.ErrEngineRefused))
	if f, _ := fieldOf(refused); f != "" || statusOf(refused) != 503 || !errors.Is(refused, docker.ErrEngineRefused) {
		t.Errorf("engine refusal = %v field %q status %d", refused, f, statusOf(refused))
	}
	if withField(errors.New("plain"), "id", CodeTaken) == nil {
		t.Error("withField dropped an error")
	}
	if f, _ := fieldOf(withField(errors.New("plain"), "id", CodeTaken)); f != "" {
		t.Error("withField named a field on an error without a status")
	}
	if f, c := fieldOf(withField(statusErr(400, "x"), "label", CodeInvalid)); f != "label" || c != CodeInvalid {
		t.Errorf("withField = %q/%s", f, c)
	}
	if f, _ := fieldOf(setupField(fieldErr(400, "settings.data", CodeInvalid, "x"))); f != "setup.data" {
		t.Errorf("setupField = %q", f)
	}
}

// TestWithFieldOnlyLabels4xx: a 5xx (a worker that can't be reached)
// is about the server, not what the admin typed, so it never names a
// field or code; a 4xx keeps the caller's. The rows are the create's
// placement calls (create.go) and the sign-in template pick.
func TestWithFieldOnlyLabels4xx(t *testing.T) {
	for _, c := range []struct{ name, field, code string }{
		{"checkPlacement", "server", CodeNotAllowed},
		{"checkReservedID", "id", CodeTaken},
		{"checkWorkerClean", "server", CodeInUse},
		{"sign_in_template", "sign_in_template", CodeInvalid},
	} {
		for _, st := range []int{500, 502, 503, 504} {
			err := withField(statusErr(st, "nas: can't reach the agent"), c.field, c.code)
			if f, code := fieldOf(err); f != "" || code != "" {
				t.Errorf("%s %d: field %q code %q, want none", c.name, st, f, code)
			}
			if statusOf(err) != st || err.Error() != "nas: can't reach the agent" {
				t.Errorf("%s %d: %v (status %d) changed", c.name, st, err, statusOf(err))
			}
		}
		for _, st := range []int{400, 404, 409, 499} {
			if f, code := fieldOf(withField(statusErr(st, "x"), c.field, c.code)); f != c.field || code != c.code {
				t.Errorf("%s %d: field %q code %q, want %q/%s", c.name, st, f, code, c.field, c.code)
			}
		}
	}
}

// TestRefusedPublicTokenNamesLineNotValue (R31): a refused listed share
// names public_access and which line was refused, never the pasted URL
// or token (the text reaches the JSON answer and the logs).
func TestRefusedPublicTokenNamesLineNotValue(t *testing.T) {
	f := newCloudFixture(t)
	f.h.SetAudit(&fakeAudit{})
	for _, in := range []string{`raw tok!SECRET1`, `tok"SECRET2`, "https://cloud.example.org/s/seg!SECRET3", "https://other.example.org/x/SECRET4", "http://[::1%SECRET5/s/a"} {
		_, err := f.h.SaveSettings("cloud", SettingsUpdate{PublicMode: strp("listed"), PublicTokens: listp("AbC123", " ", in)}, directory.Human("root"))
		if errStatus(err) != 400 {
			t.Fatalf("%q: %v, want 400", in, err)
		}
		if strings.Contains(err.Error(), "SECRET") {
			t.Errorf("%q: the refusal carries the value: %v", in, err)
		}
		if !strings.Contains(err.Error(), "line 3") {
			t.Errorf("%q: the refusal names no line: %v", in, err)
		}
		if fld, code := fieldOf(err); fld != "public_access" || code != CodeInvalid {
			t.Errorf("%q: field %q code %s", in, fld, code)
		}
	}
}
