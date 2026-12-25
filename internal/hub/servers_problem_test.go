package hub

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/agentapi"
	"github.com/portcullis/hub/internal/servers"
	"github.com/portcullis/hub/internal/state"
)

// viewOf is server id's entry in the servers list.
func viewOf(t *testing.T, h *Hub, id string) ServerView {
	t.Helper()
	for _, v := range h.Servers(context.Background()) {
		if v.ID == id {
			return v
		}
	}
	t.Fatalf("server %s isn't listed", id)
	return ServerView{}
}

// TestServerProblem (contract §17.3): one case per problem code, the
// order of the rules, and the error detail set as before.
func TestServerProblem(t *testing.T) {
	f := newFixture(t)
	nine := time.Date(2026, 12, 22, 9, 0, 0, 0, time.UTC)
	now := nine
	f.h.srvT.now = func() time.Time { return now }
	lastContact := nine.Add(-time.Hour)
	f.h.mu.Lock()
	f.h.st.Servers = map[string]state.Server{
		"down":    {Name: "Down", State: ServerReady, TunnelIP: "10.213.0.10", LastContact: lastContact},
		"cold":    {Name: "Cold", State: ServerOffline, TunnelIP: "10.213.0.11", LastContact: lastContact},
		"stale":   {Name: "Stale", State: ServerOffline, TunnelIP: "10.213.0.15", LastContact: nine.Add(-48 * time.Hour)},
		"never":   {Name: "Never", State: ServerReady, TunnelIP: "10.213.0.16"},
		"noisy":   {Name: "Noisy", State: ServerReady, TunnelIP: "10.213.0.12"},
		"fine":    {Name: "Fine", State: ServerReady, TunnelIP: "10.213.0.13"},
		"going":   {Name: "Going", Kind: state.KindClusterNode, State: ServerRevoked, RevokeAt: nine.Add(-time.Minute)},
		"gone":    {Name: "Gone", Kind: state.KindClusterNode, State: ServerRevoked, RevokeConfirmed: true},
		"parked":  {Name: "Parked", Kind: state.KindClusterNode, State: ServerRevoked, RevokeParked: "quorum_minimum", RevokeConfirmed: true},
		"voided":  {Name: "Voided", Kind: state.KindClusterNode, State: ServerRevoked, RevokeVoidOnly: true, RevokeParked: "quorum_minimum"},
		"revoked": {Name: "Revoked worker", State: ServerRevoked, TunnelIP: "10.213.0.14"},
	}
	f.h.mu.Unlock()

	// down: its polls fail since 09:00; the third miss makes it offline.
	for i := range pollMisses {
		now = nine.Add(time.Duration(i) * 30 * time.Second)
		f.h.pollMiss("down", "dial tcp 10.213.0.10:7443: connection refused")
		// never: no contact on record; its first miss is all there is.
		f.h.pollMiss("never", "timeout")
	}
	now = nine.Add(5 * time.Minute)
	// stale: offline for two days, and the Hub restarted (no poll state):
	// its first miss after the restart is now, its last contact earlier.
	f.h.pollMiss("stale", "timeout")
	// noisy: a poll reason while ready.
	long := strings.Repeat("x", 400)
	f.h.notePoll("noisy", &agentapi.Info{}, "the agent says: "+long)
	// fine: a good poll after a failed one clears the time.
	f.h.pollMiss("fine", "timeout")
	f.h.notePoll("fine", &agentapi.Info{}, "")

	for _, c := range []struct {
		id, code string
		since    time.Time
		err      string
	}{
		// The earlier of the last contact and the first failed poll.
		{"down", ProblemOffline, lastContact, "dial tcp 10.213.0.10:7443: connection refused"},
		{"cold", ProblemOffline, lastContact, ""}, // no poll since the Hub started
		{"stale", ProblemOffline, nine.Add(-48 * time.Hour), ""},
		{"never", ProblemOffline, nine, "timeout"}, // no last contact: the first failed poll
		{"noisy", ProblemAgentError, nine.Add(5 * time.Minute), untrusted("the agent says: "+long, 300)},
		{"going", ProblemRevoking, nine.Add(-time.Minute), ""},
		{"parked", ProblemRevokeParked, time.Time{}, ParkedLine("quorum_minimum")},
		{"voided", ProblemJoinVoided, time.Time{}, VoidedText},
		{"fine", "", time.Time{}, ""},
		{"gone", "", time.Time{}, ""},
		{"revoked", "", time.Time{}, ""},
		{servers.PrimaryID, "", time.Time{}, ""},
	} {
		v := viewOf(t, f.h, c.id)
		if v.Error != c.err {
			t.Errorf("%s: error %q, want %q", c.id, v.Error, c.err)
		}
		if c.code == "" {
			if v.Problem != nil {
				t.Errorf("%s: problem %+v, want none", c.id, *v.Problem)
			}
			continue
		}
		if v.Problem == nil || v.Problem.Code != c.code || !v.Problem.Since.Equal(c.since) {
			t.Errorf("%s: problem %+v, want {%s %v}", c.id, v.Problem, c.code, c.since)
		}
	}
	if e := viewOf(t, f.h, "noisy").Error; len(e) > 300+len("…") || !strings.HasSuffix(e, "…") {
		t.Errorf("noisy: the error isn't clipped")
	}

	// The JSON: null when none, {code, since} otherwise.
	b, _ := json.Marshal(viewOf(t, f.h, "fine"))
	if !strings.Contains(string(b), `"problem":null`) {
		t.Errorf("fine: %s, want problem null", b)
	}
	b, _ = json.Marshal(viewOf(t, f.h, "down"))
	if !strings.Contains(string(b), `"problem":{"code":"offline","since":"2026-12-22T08:00:00Z"}`) {
		t.Errorf("down: %s", b)
	}

	// The next good poll clears the time: a later failure starts anew.
	now = nine.Add(10 * time.Minute)
	f.h.notePoll("down", &agentapi.Info{}, "")
	f.h.pollMiss("down", "timeout")
	f.h.srvMu.Lock()
	got := f.h.polls["down"].since
	f.h.srvMu.Unlock()
	if !got.Equal(now) {
		t.Errorf("down: since %v after a good poll and a new miss, want %v", got, now)
	}
}

// TestServerViewSchedule (contract §17.3): each row's schedule, the same
// as the server's detail; none for a cluster node.
func TestServerViewSchedule(t *testing.T) {
	f := newFixture(t)
	f.h.mu.Lock()
	f.h.st.PrimaryBackups = state.BackupSchedule{Mode: "daily", Hour: 3}
	f.h.st.Servers = map[string]state.Server{
		"nas":  {Name: "NAS", State: ServerReady, TunnelIP: "10.213.0.10"},
		"pi":   {Name: "Pi", State: ServerReady, TunnelIP: "10.213.0.11", BackupSchedule: state.BackupSchedule{Mode: "weekly", Hour: 4, Weekday: 0}},
		"node": {Name: "Node", Kind: state.KindClusterNode, State: ServerReady},
	}
	f.h.mu.Unlock()
	want := map[string]*state.BackupSchedule{
		servers.PrimaryID: {Mode: "daily", Hour: 3, Weekday: 0},
		"nas":             {Mode: "off"},
		"pi":              {Mode: "weekly", Hour: 4, Weekday: 0},
		"node":            nil,
	}
	for _, v := range f.h.Servers(context.Background()) {
		w, ok := want[v.ID]
		if !ok {
			t.Fatalf("unexpected server %s", v.ID)
		}
		if w == nil {
			if v.BackupSchedule != nil {
				t.Errorf("%s: schedule %+v, want none", v.ID, *v.BackupSchedule)
			}
			b, _ := json.Marshal(v)
			if !strings.Contains(string(b), `"backup_schedule":null`) {
				t.Errorf("%s: %s, want backup_schedule null", v.ID, b)
			}
			continue
		}
		if v.BackupSchedule == nil || *v.BackupSchedule != *w {
			t.Errorf("%s: schedule %+v, want %+v", v.ID, v.BackupSchedule, *w)
			continue
		}
		d, err := f.h.ServerDetailOf(context.Background(), v.ID)
		if err != nil {
			t.Fatal(err)
		}
		if d.BackupSchedule != *v.BackupSchedule {
			t.Errorf("%s: list %+v, detail %+v", v.ID, *v.BackupSchedule, d.BackupSchedule)
		}
	}
	b, _ := json.Marshal(viewOf(t, f.h, servers.PrimaryID))
	if !strings.Contains(string(b), `"backup_schedule":{"mode":"daily","hour":3,"weekday":0}`) {
		t.Errorf("primary: %s", b)
	}
}
