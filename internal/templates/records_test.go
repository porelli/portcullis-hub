package templates

import (
	"encoding/json"
	"os"
	"strings"
	"testing"
)

// recordsVector is one entry of testdata/records_vectors.json, the
// authoritative copy of portcullis-templates tests/records_vectors.json
// (byte-identical; the templates repo's lint compares them): settings is
// the manifest's settings / files / hooks part, service extra lines of the
// compose service demo; want "" = accepted, else the refusal must contain
// want (and name setting key when key is set).
type recordsVector struct {
	Name     string   `json:"name"`
	Settings string   `json:"settings"`
	Service  string   `json:"service"`
	Env      []string `json:"env"`
	Key      string   `json:"key"`
	Want     string   `json:"want"`
}

// recordsHead is the vectors' manifest head (a header-auth app with one
// gated router on service demo).
const recordsHead = `name: App
ai: {unsupported: "test fixture"}
auth:
  method: header-auth
  group_access: true
  access_group: users_app
  admin_group: admin_app
`

func recordsCompose(service string, env []string) string {
	e := ""
	if len(env) > 0 {
		e = "    environment:\n"
		for _, n := range env {
			e += "      " + n + ": ${" + n + ":-}\n"
		}
	}
	return "services:\n  demo:\n    image: x\n" + e + service + "    labels:\n" +
		"      traefik.http.routers.app.rule: Host(`${PORTCULLIS_HOST_APP:-app.portcullis.local}`)\n" +
		"      traefik.http.routers.app.middlewares: portcullis-auth@docker,portcullis-groups@docker\n"
}

// TestRecordsVectors: the shared records rules (§13.20, R8), case for
// case with the templates validator.
func TestRecordsVectors(t *testing.T) {
	b, err := os.ReadFile("testdata/records_vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var vs []recordsVector
	if err := json.Unmarshal(b, &vs); err != nil {
		t.Fatal(err)
	}
	if len(vs) < 60 {
		t.Fatalf("%d vectors", len(vs))
	}
	var cases []settingsCase
	for _, v := range vs {
		cases = append(cases, settingsCase{v.Name, recordsHead + v.Settings, recordsCompose(v.Service, v.Env), v.Key, v.Want})
	}
	runSettingsCases(t, cases)
}

func TestAddressParse(t *testing.T) {
	for a, ok := range map[string]bool{
		"shares/k3j2m7qa/folder": true, "shares/k3j2m7qa": false, "shares/K3J2M9QA/folder": false,
		"shares/k3j2m7q1/folder": false, "Shares/k3j2m7qa/folder": false, "shares/k3j2m7qa/folder/x": false, "shares": false,
		"shares/k3j2m7qa/": false, "a/abcdefgh/b": true,
	} {
		if _, _, _, got := ParseAddress(a); got != ok {
			t.Errorf("ParseAddress(%q) = %v, want %v", a, got, ok)
		}
	}
	k, id, f, _ := ParseAddress(Address("shares", "k3j2m7qa", "folder"))
	if k != "shares" || id != "k3j2m7qa" || f != "folder" {
		t.Errorf("round trip = %s %s %s", k, id, f)
	}
}

func TestFieldOption(t *testing.T) {
	rec := &Option{Key: "shares", Type: TypeRecords, Section: "Shared folders", Delivery: Deliveries{{File: &FileDelivery{Name: "people"}}},
		Record: &RecordSpec{Label: "Share", Fields: []Option{
			{Key: "folder", Label: "Folder", Type: TypePath, Target: &SettingTarget{Service: "samba", Mount: "/shares/{id}"}, Folder: &FolderSpec{Access: FolderWrite}},
			{Key: "readers", Label: "Readers", Type: TypeGroups, Render: &Render{ExpandMembers: true}},
		}}}
	p := FieldOption(rec, rec.RecordField("folder"), "k3j2m7qa")
	if p.Key != "shares/k3j2m7qa/folder" || p.Target.Mount != "/shares/k3j2m7qa" || p.Delivery != nil || p.Section != "Shared folders" {
		t.Errorf("path field = %+v %+v", p, p.Target)
	}
	if rec.Record.Fields[0].Target.Mount != "/shares/{id}" {
		t.Error("FieldOption changed the manifest's target")
	}
	g := FieldOption(rec, rec.RecordField("readers"), "k3j2m7qa")
	if len(g.Delivery) != 1 || g.Delivery[0].File == nil || g.Delivery[0].File.Name != "people" || !g.Delivery[0].File.Render.ExpandMembers || g.Render != nil {
		t.Errorf("group field deliveries = %+v", g.Delivery)
	}
	if RecordMountBase(rec.RecordField("folder")) != "/shares" || !strings.HasSuffix(Address("a", "abcdefgh", "b"), "/b") {
		t.Error("RecordMountBase")
	}
}

func TestNumberedSeries(t *testing.T) {
	for _, c := range []struct {
		keys []string
		bad  bool
	}{
		{[]string{"share1_name", "share2_name"}, true},
		{[]string{"foo1", "foo2"}, true},
		{[]string{"foo1", "bar2"}, false},
		{[]string{"s3_bucket", "s3_region"}, false},
		{[]string{"v1", "v10"}, true},
		{[]string{"disk", "disks"}, false},
	} {
		var opts []Option
		for _, k := range c.keys {
			opts = append(opts, Option{Key: k})
		}
		if _, _, got := numberedSeries(opts); got != c.bad {
			t.Errorf("numberedSeries(%v) = %v, want %v", c.keys, got, c.bad)
		}
	}
}

func TestDeviceRefusal(t *testing.T) {
	for p, ok := range map[string]bool{"/dev/sda": true, "/dev/nvme0n1": true, "/dev/video0": true, "/dev/ttyUSB0": true,
		"/dev/mem": false, "/dev/tty": false, "/dev/tty3": false, "/dev/pts": false, "/dev/pts/1": false, "/dev/vhost-vsock": false, "/dev/x/../mem": false} {
		if got := DeviceRefusal(p) == ""; got != ok {
			t.Errorf("DeviceRefusal(%q) ok = %v, want %v", p, got, ok)
		}
	}
}
