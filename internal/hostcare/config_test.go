package hostcare

import (
	"bytes"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"
)

// The §21.2 config reader's tests, ported from hostcare's own
// (core hostcare/tests/vectors.rs: config_*), and §21.7's (maintenance_file).

func configDoc(carrier, server string, holdsCore bool, writerUID uint64, operator, checkout, lockFile, textfile, runtime string) []byte {
	return fmt.Appendf(nil, `{"v": 1, "carrier": "%s", "server": "%s", "holds_core": %v,
            "in_dir": "/srv/portcullis/hostcare-data/hub", "out_dir": "/srv/portcullis/hostcare-data/host",
            "textfile_dir": %s, "writer_uid": %d, "operator": %s,
            "checkout": %s, "lock_file": %s, "runtime": "%s"}`,
		carrier, server, holdsCore, textfile, writerUID, operator, checkout, lockFile, runtime)
}

const testOperator = `{"user": "pc", "uid": 1000, "gid": 1000, "home": "/home/pc", "runtime_dir": null}`

func primaryConfig() []byte {
	return configDoc("primary", "primary", true, 10001, testOperator, `"/srv/portcullis"`,
		`"/srv/portcullis/.portcullis.lock"`, `"/srv/portcullis/monitoring/textfile"`, "docker")
}

func configID(t *testing.T, b []byte) string {
	t.Helper()
	_, err := DecodeConfig(b)
	var de *DocError
	if !errors.As(err, &de) {
		t.Fatalf("not refused as a document: %v", err)
	}
	return de.ID
}

func TestConfigPrimaryExampleDecodes(t *testing.T) {
	c, err := DecodeConfig(primaryConfig())
	if err != nil {
		t.Fatal(err)
	}
	if c.Operator == nil || c.Operator.User != "pc" || c.WriterUID != 10001 {
		t.Fatalf("%+v", c)
	}
	rootless := strings.Replace(string(primaryConfig()), `"runtime_dir": null`, `"runtime_dir": "/run/user/1000"`, 1)
	if id := configID(t, []byte(rootless)); id != "bad_runtime_dir" {
		t.Fatalf("runtime_dir on docker: %s", id)
	}
	podman := strings.Replace(rootless, `"runtime": "docker"`, `"runtime": "podman"`, 1)
	if _, err := DecodeConfig([]byte(podman)); err != nil {
		t.Fatal(err)
	}
}

func TestConfigWriterUIDIsTheHostUID(t *testing.T) {
	podman := strings.NewReplacer(`"runtime": "docker"`, `"runtime": "podman"`, `"writer_uid": 10001`, `"writer_uid": 110000`).Replace(string(primaryConfig()))
	if c, err := DecodeConfig([]byte(podman)); err != nil || c.WriterUID != 110000 {
		t.Fatalf("%+v %v", c, err)
	}
	worker := configDoc("worker", "w1", false, 110007, testOperator, `"/srv/portcullis"`, `"/srv/portcullis/.portcullis.lock"`, "null", "podman")
	if c, err := DecodeConfig(worker); err != nil || c.WriterUID != 110007 {
		t.Fatalf("%+v %v", c, err)
	}
	rootWorker := configDoc("worker", "w1", false, 0, testOperator, `"/srv/portcullis"`, `"/srv/portcullis/.portcullis.lock"`, "null", "docker")
	if id := configID(t, rootWorker); id != "bad_writer_uid" {
		t.Fatalf("root worker: %s", id)
	}
	node := configDoc("kubernetes", "n1", false, 10001, "null", "null", "null", "null", "kubernetes")
	if id := configID(t, node); id != "bad_writer_uid" {
		t.Fatalf("a node's writer 10001: %s", id)
	}
	// u32: one past 2^32 − 1.
	big := configDoc("worker", "w1", false, 1<<32, testOperator, `"/srv/portcullis"`, `"/srv/portcullis/.portcullis.lock"`, "null", "docker")
	if id := configID(t, big); id != "bad_writer_uid" {
		t.Fatalf("2^32: %s", id)
	}
}

func TestConfigWorkerRequiresCheckoutAndOperator(t *testing.T) {
	worker := func(operator, checkout, lock string) []byte {
		return configDoc("worker", "w1", false, 10008, operator, checkout, lock, "null", "docker")
	}
	if _, err := DecodeConfig(worker(testOperator, `"/srv/portcullis"`, `"/srv/portcullis/.portcullis.lock"`)); err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		doc []byte
		id  string
	}{
		{worker(testOperator, "null", "null"), "bad_checkout"},
		{worker("null", `"/srv/portcullis"`, `"/srv/portcullis/.portcullis.lock"`), "bad_operator"},
		{worker(strings.Replace(testOperator, "/home/pc", "home/pc", 1), `"/srv/portcullis"`, `"/srv/portcullis/.portcullis.lock"`), "bad_home"},
		{configDoc("kubernetes", "n1", false, 0, testOperator, "null", "null", "null", "kubernetes"), "bad_operator"},
	} {
		if id := configID(t, c.doc); id != c.id {
			t.Errorf("%s: %s", c.doc, id)
		}
	}
	node := configDoc("kubernetes", "n1", false, 0, "null", "null", "null", "null", "kubernetes")
	if _, err := DecodeConfig(node); err != nil {
		t.Fatal(err)
	}
	// The kubernetes install host (holds_core): operator, checkout and lock.
	host := configDoc("kubernetes", "n1", true, 0, testOperator, `"/srv/portcullis"`, `"/srv/portcullis/.portcullis.lock"`, "null", "kubernetes")
	if c, err := DecodeConfig(host); err != nil || !c.HoldsCore {
		t.Fatalf("%+v %v", c, err)
	}
	if id := configID(t, configDoc("kubernetes", "n1", true, 0, "null", "null", "null", "null", "kubernetes")); id != "bad_operator" {
		t.Fatalf("install host without operator: %s", id)
	}
}

func TestConfigValueRules(t *testing.T) {
	base := string(primaryConfig())
	for _, c := range []struct{ from, to, id string }{
		{`"writer_uid": 10001`, `"writer_uid": 0`, "bad_writer_uid"},
		{`"holds_core": true`, `"holds_core": false`, "bad_holds_core"},
		{`"server": "primary"`, `"server": "w1"`, "bad_server"},
		{"hostcare-data/hub", "hostcare-data/../hub", "bad_in_dir"},
		{"hostcare-data/host", "hostcare-data//host", "bad_out_dir"},
		{`"textfile_dir": "/srv/portcullis/monitoring/textfile"`, `"textfile_dir": null`, "bad_textfile_dir"},
		{`"uid": 1000`, `"uid": 0`, "bad_uid"},
		{`"user": "pc"`, `"user": "Pc"`, "bad_user"},
		{`"lock_file": "/srv/portcullis/.portcullis.lock"`, `"lock_file": "/tmp/.portcullis.lock"`, "bad_lock_file"},
		{`"runtime": "docker"`, `"runtime": "kubernetes"`, "bad_runtime"},
		{`"carrier": "primary"`, `"carrier": "laptop"`, "bad_carrier"},
		{`"uid": 1000`, `"uid": 1000.0`, "bad_uid"},
		{`"gid": 1000`, `"gid": 0`, "bad_gid"},
		{`"runtime": "docker"`, `"runtime": "lxc"`, "bad_runtime"},
		{`"v": 1`, `"v": 2`, "bad_version"},
		{`"user": "pc"`, `"user": "pc", "extra": 1`, "unknown_key"}, // the operator is closed (§21.18)
		{`"v": 1,`, `"v": 1, "crit": ["extra"],`, "unknown_critical"},
		{`"checkout": "/srv/portcullis",`, ``, "missing_key"},
		{`"holds_core": true`, `"holds_core": null`, "null_key"},
	} {
		doc := strings.Replace(base, c.from, c.to, 1)
		if doc == base {
			t.Fatalf("%s: no change", c.from)
		}
		if id := configID(t, []byte(doc)); id != c.id {
			t.Errorf("%s -> %s: %s, want %s", c.from, c.to, id, c.id)
		}
	}
	// An unknown key outside the operator is ignored (§21.18).
	if _, err := DecodeConfig([]byte(strings.Replace(base, `"v": 1,`, `"v": 1, "extra": {"a": [1]},`, 1))); err != nil {
		t.Fatalf("an unknown top-level key: %v", err)
	}
	// A kubernetes node name, and a worker id.
	for server, ok := range map[string]bool{"n1": true, "0n": true, "a-b": true, "a-": false, "-a": false, "A1": false, strings.Repeat("a", 63): true, strings.Repeat("a", 64): false} {
		doc := configDoc("kubernetes", server, false, 0, "null", "null", "null", "null", "kubernetes")
		if _, err := DecodeConfig(doc); (err == nil) != ok {
			t.Errorf("node %q: %v", server, err)
		}
	}
	// The cap is 8 KiB, whitespace included.
	big := append(primaryConfig(), bytes.Repeat([]byte(" "), MaxConfig-len(primaryConfig()))...)
	if _, err := DecodeConfig(big); err != nil {
		t.Fatal(err)
	}
	if id := configID(t, append(big, ' ')); id != "too_large" {
		t.Fatalf("over the cap: %s", id)
	}
}

func TestConfigEncodeRoundTrip(t *testing.T) {
	c, err := DecodeConfig(primaryConfig())
	if err != nil {
		t.Fatal(err)
	}
	b, err := EncodeConfig(c)
	if err != nil {
		t.Fatal(err)
	}
	back, err := DecodeConfig(b)
	if err != nil || back.Server != "primary" || back.Operator.Home != "/home/pc" || *back.Checkout != "/srv/portcullis" {
		t.Fatalf("%s: %+v %v", b, back, err)
	}
	c.Carrier = "kubernetes"
	if _, err := EncodeConfig(c); err == nil {
		t.Fatal("an invalid config encodes")
	}
}

func TestMaintenanceFile(t *testing.T) {
	now := time.Date(2026, 12, 27, 10, 5, 0, 0, time.UTC)
	granted := []byte(`{"v": 1, "state": "granted", "until": "2026-12-27T12:00:00Z", "why": null, "at": "2026-12-27T10:00:00Z", "solo": false}`)
	m, err := DecodeMaintenanceFile(granted, now)
	if err != nil || m.Solo || m.State != "granted" || m.Until == nil {
		t.Fatalf("%+v %v", m, err)
	}
	refused := []byte(`{"v": 1, "state": "refused", "until": null, "why": "outside_window: not in the window", "at": "2026-12-27T10:00:00Z", "solo": true}`)
	if _, err := DecodeMaintenanceFile(refused, now); err != nil {
		t.Fatal(err)
	}
	id := func(b []byte, at time.Time) string {
		_, err := DecodeMaintenanceFile(b, at)
		var de *DocError
		if !errors.As(err, &de) {
			t.Fatalf("%s: %v", b, err)
		}
		return de.ID
	}
	for _, c := range []struct{ doc, id string }{
		{`{"v": 1, "state": "granted", "until": null, "why": null, "at": "2026-12-27T10:00:00Z", "solo": false}`, "bad_until"},
		{`{"v": 1, "state": "refused", "until": null, "why": null, "at": "2026-12-27T10:00:00Z", "solo": false}`, "bad_why"},
		{`{"v": 1, "state": "granted", "until": "2026-12-27T12:00:00Z", "why": "x", "at": "2026-12-27T10:00:00Z", "solo": false}`, "bad_why"},
		{`{"v": 1, "state": "wanted", "until": null, "why": "x", "at": "2026-12-27T10:00:00Z", "solo": false}`, "bad_state"},
		{`{"v": 1, "state": "refused", "until": null, "why": "x", "at": "2026-12-27T10:00:00.5Z", "solo": false}`, "bad_time"},
		{`{"v": 1, "state": "refused", "until": null, "why": "x", "at": "2026-12-27T10:00:00Z", "solo": false, "kind": "rate_limited", "kind": "x"}`, "duplicate_key"},
		{`{"v": 1, "state": "refused", "until": null, "why": "` + strings.Repeat("é", 201) + `", "at": "2026-12-27T10:00:00Z", "solo": false}`, "bad_why"},
	} {
		if got := id([]byte(c.doc), now); got != c.id {
			t.Errorf("%s: %s, want %s", c.doc, got, c.id)
		}
	}
	// An unknown key is ignored (§21.18).
	if _, err := DecodeMaintenanceFile([]byte(`{"v": 1, "state": "refused", "until": null, "why": "x", "at": "2026-12-27T10:00:00Z", "solo": false, "kind": "rate_limited"}`), now); err != nil {
		t.Fatalf("an unknown key: %v", err)
	}
	// Older than 10 min is stale; more than 5 min ahead is future.
	if got := id(granted, now.Add(5*time.Minute+time.Second)); got != "stale" {
		t.Fatalf("10 min 1 s old: %s", got)
	}
	if got := id(granted, time.Date(2026, 12, 27, 9, 54, 59, 0, time.UTC)); got != "future" {
		t.Fatalf("5 min 1 s ahead: %s", got)
	}
	big := append(append([]byte{}, granted...), bytes.Repeat([]byte(" "), 1025-len(granted))...)
	if got := id(big, now); got != "too_large" {
		t.Fatalf("over 1 KiB: %s", got)
	}
	// Encode: a granted file and a refused one read back.
	until := now.Add(time.Hour)
	why := "a Portcullis operation is running"
	for _, f := range []MaintenanceFile{{V: 1, State: "granted", Until: &until, At: now}, {V: 1, State: "refused", Why: &why, At: now, Solo: true}} {
		b, err := EncodeMaintenanceFile(f)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := DecodeMaintenanceFile(b, now); err != nil {
			t.Fatalf("%s: %v", b, err)
		}
		if bytes.Contains(b, []byte(`"kind"`)) {
			t.Fatalf("%s has a kind", b)
		}
	}
	if _, err := EncodeMaintenanceFile(MaintenanceFile{V: 1, State: "granted", At: now}); err == nil {
		t.Fatal("a granted file without until encodes")
	}
}
