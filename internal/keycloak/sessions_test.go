package keycloak_test

import (
	"context"
	"fmt"
	"reflect"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/keycloak"
	"github.com/portcullis/hub/internal/keycloak/kctest"
)

// TestClientUserSessionsPagesAndCaps (contract §11.13): the gateway
// client's user sessions, paged by 100 and capped at 500 — past the cap
// the first 500 and more; the username lowercased; times from epoch ms;
// the IP never kept. An unknown client and Keycloak down are errors.
func TestClientUserSessionsPagesAndCaps(t *testing.T) {
	ctx := context.Background()
	kc := kctest.New(t)
	c := keycloak.New(kc.HTTP.URL, "admin", "admin")
	id := kc.AddClient(keycloak.ForwardAuthClient, nil)
	start := time.Date(2026, 12, 18, 9, 0, 0, 0, time.UTC)
	mk := func(n int) []map[string]any {
		out := []map[string]any{}
		for i := range n {
			out = append(out, map[string]any{"id": fmt.Sprintf("s-%d", i), "userId": fmt.Sprintf("u-%d", i%7), "username": fmt.Sprintf("Alice%d", i%7),
				"ipAddress": "203.0.113.9", "start": start.UnixMilli(), "lastAccess": start.Add(time.Minute).UnixMilli(), "clients": map[string]any{"x": keycloak.ForwardAuthClient}})
		}
		return out
	}
	kc.With(func() { kc.UserSessions = map[string][]map[string]any{id: mk(150)} })
	ss, more, err := c.ClientUserSessions(ctx, keycloak.ForwardAuthClient, 0)
	if err != nil || more || len(ss) != 150 {
		t.Fatalf("150 sessions: %d, %v, %v", len(ss), more, err)
	}
	if want := (keycloak.UserSession{ID: "s-0", UserID: "u-0", Username: "alice0", Start: start, LastAccess: start.Add(time.Minute)}); !reflect.DeepEqual(ss[0], want) {
		t.Errorf("session = %+v, want %+v", ss[0], want)
	}
	if n := kc.CountCalls("GET /admin/realms/portcullis/clients/" + id + "/user-sessions"); n != 2 {
		t.Errorf("%d pages, want 2 (100 + 50)", n)
	}
	kc.With(func() { kc.UserSessions[id] = mk(501) })
	if ss, more, err := c.ClientUserSessions(ctx, keycloak.ForwardAuthClient, 9999); err != nil || !more || len(ss) != keycloak.UserSessionsMax {
		t.Errorf("501 sessions: %d, %v, %v", len(ss), more, err)
	}
	kc.With(func() { kc.UserSessions[id] = mk(500) })
	if ss, more, err := c.ClientUserSessions(ctx, keycloak.ForwardAuthClient, 0); err != nil || more || len(ss) != 500 {
		t.Errorf("exactly 500: %d, %v, %v", len(ss), more, err)
	}
	if _, _, err := c.ClientUserSessions(ctx, "no-such-client", 0); err == nil {
		t.Error("an unknown client: want an error")
	}
	kc.SetFailPrefix("GET /admin/realms/portcullis/clients/" + id + "/user-sessions")
	if _, _, err := c.ClientUserSessions(ctx, keycloak.ForwardAuthClient, 0); err == nil {
		t.Error("a failing listing: want an error")
	}
	kc.SetFailPrefix("")
	kc.SetDown(true)
	if _, _, err := c.ClientUserSessions(ctx, keycloak.ForwardAuthClient, 0); err == nil {
		t.Error("Keycloak down: want an error")
	}
}

// TestClientSessionStats: Keycloak's counts are strings (numbers are read
// too); a malformed count is an error, never a 0.
func TestClientSessionStats(t *testing.T) {
	ctx := context.Background()
	kc := kctest.New(t)
	c := keycloak.New(kc.HTTP.URL, "admin", "admin")
	if st, err := c.ClientSessionStats(ctx); err != nil || len(st) != 0 {
		t.Fatalf("none: %v, %v", st, err)
	}
	kc.With(func() {
		kc.SessionStats = []map[string]any{
			{"id": "c1", "clientId": "portcullis-forward-auth", "active": "3", "offline": "0"},
			{"id": "c2", "clientId": "grafana-a", "active": 2, "offline": "5"},
			{"id": "c3", "clientId": "vikunja"},
		}
	})
	st, err := c.ClientSessionStats(ctx)
	want := []keycloak.ClientSessionStat{{ClientID: "portcullis-forward-auth", Active: 3}, {ClientID: "grafana-a", Active: 2, Offline: 5}, {ClientID: "vikunja"}}
	if err != nil || !reflect.DeepEqual(st, want) {
		t.Errorf("stats = %+v, %v", st, err)
	}
	for _, bad := range []any{"-1", "three", 1.5, true} {
		kc.With(func() { kc.SessionStats = []map[string]any{{"clientId": "x", "active": bad}} })
		if _, err := c.ClientSessionStats(ctx); err == nil {
			t.Errorf("active %v accepted", bad)
		}
	}
	kc.SetDown(true)
	if _, err := c.ClientSessionStats(ctx); err == nil {
		t.Error("Keycloak down: want an error")
	}
}

// TestRealmLiveEvents: the realm-wide LOGIN / LOGIN_ERROR and IMPERSONATE
// reads send no user, page, cap, and carry the event's sessionId.
func TestRealmLiveEvents(t *testing.T) {
	ctx := context.Background()
	kc := kctest.New(t)
	c := keycloak.New(kc.HTTP.URL, "admin", "admin")
	now := time.Now().UTC()
	ms := now.Add(-10 * time.Minute).UnixMilli()
	kc.With(func() {
		kc.Events = append(kc.Events, map[string]any{"time": ms, "type": "IMPERSONATE", "userId": "u-1", "sessionId": "sess-imp",
			"details": map[string]any{"pc_imp": "0123456789abcdef0123456789abcdef", "pc_act": "root"}})
		for i := range 130 {
			typ := "LOGIN"
			if i%2 == 1 {
				typ = "LOGIN_ERROR"
			}
			kc.Events = append(kc.Events, map[string]any{"time": ms, "type": typ, "userId": fmt.Sprintf("u-%d", i), "sessionId": fmt.Sprintf("sess-%d", i)})
		}
		kc.Events = append(kc.Events, map[string]any{"time": ms, "type": "UPDATE_CREDENTIAL", "userId": "u-1"})
	})
	evs, more, err := c.RealmLoginEvents(ctx, now.Add(-time.Hour), now, 50)
	if err != nil || !more || len(evs) != 50 {
		t.Fatalf("RealmLoginEvents = %d, %v, %v", len(evs), more, err)
	}
	if evs[0].SessionID != "sess-0" || evs[0].Type != "LOGIN" {
		t.Errorf("event = %+v", evs[0])
	}
	var q map[string][]string
	kc.With(func() { q = kc.EventsQuery })
	if _, ok := q["user"]; ok || !reflect.DeepEqual(q["type"], []string{"LOGIN", "LOGIN_ERROR"}) {
		t.Errorf("query = %v", q)
	}
	evs, more, err = c.RealmLoginEvents(ctx, now.Add(-time.Hour), now, 500)
	if err != nil || more || len(evs) != 130 {
		t.Errorf("all: %d, %v, %v", len(evs), more, err)
	}
	imp, more, err := c.RealmImpersonateEvents(ctx, now.Add(-time.Hour), now)
	if err != nil || more || len(imp) != 1 || imp[0].SessionID != "sess-imp" || imp[0].Details["pc_act"] != "root" || imp[0].UserID != "u-1" {
		t.Errorf("RealmImpersonateEvents = %+v, %v, %v", imp, more, err)
	}
	kc.With(func() { q = kc.EventsQuery })
	if _, ok := q["user"]; ok || !reflect.DeepEqual(q["type"], []string{"IMPERSONATE"}) {
		t.Errorf("impersonate query = %v", q)
	}
	if _, _, err := c.RealmLoginEvents(ctx, now.Add(-time.Hour), now, 0); err == nil {
		t.Error("max 0 accepted")
	}
	kc.SetDown(true)
	if _, _, err := c.RealmLoginEvents(ctx, now.Add(-time.Hour), now, 50); err == nil {
		t.Error("Keycloak down: want an error")
	}
	if _, _, err := c.RealmImpersonateEvents(ctx, now.Add(-time.Hour), now); err == nil {
		t.Error("Keycloak down: want an error")
	}
}

// TestUsernameByID: a known id's lowercase username; an unknown one is
// not found (no error); a malformed id is never sent.
func TestUsernameByID(t *testing.T) {
	ctx := context.Background()
	kc := kctest.New(t)
	c := keycloak.New(kc.HTTP.URL, "admin", "admin")
	u := kc.Import("alice")
	if name, ok, err := c.UsernameByID(ctx, u.ID); err != nil || !ok || name != "alice" {
		t.Errorf("known = %q %v %v", name, ok, err)
	}
	if name, ok, err := c.UsernameByID(ctx, "user-999"); err != nil || ok || name != "" {
		t.Errorf("unknown = %q %v %v", name, ok, err)
	}
	before := kc.CountCalls("GET /admin/realms/portcullis/users")
	if _, _, err := c.UsernameByID(ctx, "../x"); err == nil {
		t.Error("a malformed id accepted")
	}
	if kc.CountCalls("GET /admin/realms/portcullis/users") != before {
		t.Error("a malformed id was sent")
	}
	kc.SetDown(true)
	if _, _, err := c.UsernameByID(ctx, u.ID); err == nil {
		t.Error("Keycloak down: want an error")
	}
}

// TestEventSessionID: the sessionId of a person's events is parsed too.
func TestEventSessionID(t *testing.T) {
	ctx := context.Background()
	kc := kctest.New(t)
	c := keycloak.New(kc.HTTP.URL, "admin", "admin")
	uid := "11111111-2222-3333-4444-555555555555"
	now := time.Now().UTC()
	kc.With(func() {
		kc.Events = []map[string]any{{"time": now.Add(-time.Minute).UnixMilli(), "type": "LOGIN", "userId": uid, "sessionId": "abc"}}
	})
	evs, err := c.LoginEvents(ctx, uid, now.Add(-time.Hour), now, 10)
	if err != nil || len(evs) != 1 || evs[0].SessionID != "abc" {
		t.Errorf("events = %+v, %v", evs, err)
	}
}
