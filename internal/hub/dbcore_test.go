package hub

import (
	"strings"
	"testing"

	"github.com/portcullis/hub/internal/dbupgrade"
	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/runtime"
)

// Core's Postgres job through the Hub (contract §13.19 "Core databases"):
// only core's own volume, the pinned helper, the data's owner, refusals
// with nothing run.
func TestCorePostgres(t *testing.T) {
	f := newFixtureExtra(t, nil, nil)
	audit := &fakeAudit{}
	f.h.SetAudit(audit)
	t.Cleanup(dbupgrade.SetHelperForTest("postgres", 17, 18, helper1718))
	var specs []runtime.JobSpec
	f.engine.setJob(func(s runtime.JobSpec, onLine func(string)) (*runtime.JobResult, error) {
		specs = append(specs, s)
		onLine("PCU phase=upgrade pct=50")
		return &runtime.JobResult{ExitCode: 0, Output: []byte("PCU result=ok method=link\n")}, nil
	})
	host := directory.Human(HostActor)
	run := func(req CorePGRequest) (int, []string, error) {
		var lines []string
		code, err := f.h.CorePostgres(t.Context(), req, host, func(l string) { lines = append(lines, l) })
		return code, lines, err
	}
	if _, _, err := run(CorePGRequest{Cmd: "status"}); errStatus(err) != 404 {
		t.Fatalf("no volume: %v", err)
	}
	f.engine.addVolume(CorePGVolume(), "someone-else", CorePGVolumeKey, 70, fakeFile{Name: "PG_VERSION", Mode: 0600, UID: 70, GID: 70, Body: "17\n"})
	if _, _, err := run(CorePGRequest{Cmd: "status"}); errStatus(err) != 409 || !strings.Contains(err.Error(), "isn't core's") {
		t.Fatalf("foreign volume: %v", err)
	}
	f.engine.addVolume(CorePGVolume(), coreProject, CorePGVolumeKey, 70, fakeFile{Name: "PG_VERSION", Mode: 0600, UID: 70, GID: 70, Body: "17\n"})
	code, lines, err := run(CorePGRequest{Cmd: "status"})
	if err != nil || code != 0 || len(lines) != 1 || lines[0] != "PCU status major=17 layout=flat owner=70:70 journal=none" {
		t.Fatalf("status %d %v %v", code, lines, err)
	}
	for name, c := range map[string]struct {
		req  CorePGRequest
		text string
	}{
		"bad cmd":   {CorePGRequest{Cmd: "trial", From: 17, To: 18}, "cmd must be"},
		"no helper": {CorePGRequest{Cmd: "upgrade", From: 16, To: 17}, "no pinned upgrade helper"},
		"not 16":    {CorePGRequest{Cmd: "upgrade", From: 16, To: 18}, "the data is PostgreSQL 17, not 16"},
	} {
		if _, _, err := run(c.req); err == nil || !strings.Contains(err.Error(), c.text) {
			t.Errorf("%s: %v", name, err)
		}
	}
	code, lines, err = run(CorePGRequest{Cmd: "upgrade", From: 17, To: 18, Check: true})
	if err != nil || code != 0 || len(specs) != 1 || lines[0] != "PCU phase=upgrade pct=50" {
		t.Fatalf("upgrade %d %v %v", code, lines, err)
	}
	s := specs[0]
	if s.Image != helper1718 || s.Volume.Name != "portcullis_postgres_data" || s.User != "70:70" || s.Cmd[0] != "upgrade" || s.Label != "dbupgrade:core" {
		t.Fatalf("job %+v", s)
	}
	if e := audit.last(); e.Action != "core.db_upgrade" || !strings.Contains(e.Detail, "cmd=upgrade from=17 to=18 exit=0") {
		t.Fatalf("audit %+v", e)
	}
	// A journal (an upgrade stopped part-way) refuses a new upgrade.
	f.engine.setVolumeFile(CorePGVolume(), dbupgrade.JournalPath, "step=linking\nmethod=link\n", 70)
	if _, _, err := run(CorePGRequest{Cmd: "upgrade", From: 17, To: 18}); errStatus(err) != 409 || !strings.Contains(err.Error(), "stopped part-way") {
		t.Fatalf("journal: %v", err)
	}
	// Root-owned data: never.
	f.engine.setVolumeFile(CorePGVolume(), dbupgrade.JournalPath, "\x00", 70)
	f.engine.setVolumeFile(CorePGVolume(), "PG_VERSION", "17\n", 0)
	if _, _, err := run(CorePGRequest{Cmd: "upgrade", From: 17, To: 18}); err == nil || !strings.Contains(err.Error(), "owned by root") {
		t.Fatalf("root: %v", err)
	}
	if len(specs) != 1 {
		t.Fatalf("a refusal ran a job: %d", len(specs))
	}
}
