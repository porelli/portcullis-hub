package keycloak

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/Nerzal/gocloak/v14"
)

// The Live page's reads (contract §11.13): a client's user sessions, the
// realm's per-client session counts, the realm-wide sign-ins and
// impersonation starts, and a username by user id. All of them only read.

// UserSession is one of a client's user sessions (Keycloak's
// UserSessionRepresentation): the session id, the user, when it started
// and when it was last used (epoch ms in Keycloak). The IP is never kept.
type UserSession struct {
	ID         string
	UserID     string
	Username   string
	Start      time.Time
	LastAccess time.Time
}

// userSessionsPage and UserSessionsMax bound ClientUserSessions: pages of
// 100, at most 500 sessions.
const (
	userSessionsPage = 100
	UserSessionsMax  = 500
)

// ClientUserSessions reads clientID's user sessions (GET
// …/clients/{uuid}/user-sessions?first=&max=), paged by 100, at most max
// (capped at UserSessionsMax). more says Keycloak had more than were read
// (one probe past the cap). A client Keycloak doesn't have is an error.
func (c *Client) ClientUserSessions(ctx context.Context, clientID string, max int) (out []UserSession, more bool, err error) {
	if max < 1 || max > UserSessionsMax {
		max = UserSessionsMax
	}
	tok, err := c.token(ctx)
	if err != nil {
		return nil, false, err
	}
	cl, err := c.findClient(ctx, tok, clientID)
	if err != nil {
		return nil, false, err
	}
	if cl == nil || str(cl.ID) == "" {
		return nil, false, fmt.Errorf("user sessions: Keycloak has no client %s", clientID)
	}
	uuid := url.PathEscape(str(cl.ID))
	out = []UserSession{}
	for len(out) < max {
		n := min(userSessionsPage, max-len(out))
		page, err := c.api().GetClientUserSessions(ctx, tok, Realm, uuid, gocloak.GetClientUserSessionsParams{First: gocloak.IntP(len(out)), Max: gocloak.IntP(n)})
		if err != nil {
			return nil, false, opErr("list the user sessions of "+clientID, err)
		}
		for _, s := range page {
			if s == nil || str(s.ID) == "" {
				continue
			}
			out = append(out, UserSession{ID: str(s.ID), UserID: str(s.UserID), Username: strings.ToLower(str(s.Username)),
				Start: sessionTime(s.Start), LastAccess: sessionTime(s.LastAccess)})
		}
		if len(page) < n {
			return out[:min(len(out), max)], false, nil
		}
	}
	// The cap reached: one more past it says whether there is more.
	probe, err := c.api().GetClientUserSessions(ctx, tok, Realm, uuid, gocloak.GetClientUserSessionsParams{First: gocloak.IntP(len(out)), Max: gocloak.IntP(1)})
	if err != nil {
		return out[:max], true, nil // unknown beyond the cap: treat as more
	}
	return out[:max], len(probe) > 0, nil
}

func sessionTime(p *int64) time.Time {
	if p == nil || *p <= 0 {
		return time.Time{}
	}
	return time.UnixMilli(*p).UTC()
}

// ClientSessionStat is one client's session counts (GET
// …/client-session-stats): Keycloak lists only the clients with any
// session, each count a string in its answer.
type ClientSessionStat struct {
	ClientID string
	Active   int
	Offline  int
}

// ClientSessionStats reads the realm's per-client session counts.
// Keycloak answers {id, clientId, active, offline} with the counts as
// strings; numbers are read too. A count that isn't a whole number ≥ 0
// is an error (never read as 0).
func (c *Client) ClientSessionStats(ctx context.Context) ([]ClientSessionStat, error) {
	tok, err := c.token(ctx)
	if err != nil {
		return nil, err
	}
	resp, err := c.api().GetRequestWithBearerAuth(ctx, tok).Get(c.BaseURL + "/admin/realms/" + Realm + "/client-session-stats")
	if err != nil {
		return nil, fmt.Errorf("read the client session stats: %w", err)
	}
	if resp.IsError() {
		return nil, &HTTPError{Op: "read the client session stats", Status: resp.StatusCode()}
	}
	var reps []struct {
		ClientID string          `json:"clientId"`
		Active   json.RawMessage `json:"active"`
		Offline  json.RawMessage `json:"offline"`
	}
	if err := json.Unmarshal(resp.Body(), &reps); err != nil {
		return nil, fmt.Errorf("read the client session stats: not a JSON list")
	}
	out := make([]ClientSessionStat, 0, len(reps))
	for _, r := range reps {
		a, aerr := statCount(r.Active)
		o, oerr := statCount(r.Offline)
		if r.ClientID == "" || aerr != nil || oerr != nil {
			return nil, fmt.Errorf("read the client session stats: a malformed entry")
		}
		out = append(out, ClientSessionStat{ClientID: r.ClientID, Active: a, Offline: o})
	}
	return out, nil
}

// statCount is a count of client-session-stats: "3" or 3; absent is 0.
func statCount(raw json.RawMessage) (int, error) {
	if len(raw) == 0 || string(raw) == "null" {
		return 0, nil
	}
	var s string
	if json.Unmarshal(raw, &s) == nil {
		raw = json.RawMessage(s)
	}
	n, err := strconv.Atoi(strings.TrimSpace(string(raw)))
	if err != nil || n < 0 {
		return 0, fmt.Errorf("not a count")
	}
	return n, nil
}

// LiveLoginTypes are the types RealmLoginEvents reads: the sign-ins and
// their failures (never IMPERSONATE, never the credential events).
var LiveLoginTypes = []string{"LOGIN", "LOGIN_ERROR"}

// realmLoginPage is RealmLoginEvents' page size.
const realmLoginPage = 100

// RealmLoginEvents reads the realm's LOGIN and LOGIN_ERROR events with
// from <= time < to for every user at once (no user filter), newest
// first, paged by 100, at most max; more says there were more.
func (c *Client) RealmLoginEvents(ctx context.Context, from, to time.Time, max int) (evs []Event, more bool, err error) {
	return c.realmEvents(ctx, "realm login events", LiveLoginTypes, from, to, max)
}

// realmImpersonateMax bounds RealmImpersonateEvents (an impersonation
// lasts at most 30 minutes, and few run at once).
const realmImpersonateMax = 200

// RealmImpersonateEvents reads the realm's IMPERSONATE events with from
// <= time < to (contract §8.1: user = the person, sessionId = the
// impersonated session, details pc_imp = the id and pc_act = the
// administrator), newest first, at most 200; more says there were more.
func (c *Client) RealmImpersonateEvents(ctx context.Context, from, to time.Time) (evs []Event, more bool, err error) {
	return c.realmEvents(ctx, "realm impersonate events", []string{"IMPERSONATE"}, from, to, realmImpersonateMax)
}

// realmEvents pages through the realm's events of types (every user).
func (c *Client) realmEvents(ctx context.Context, what string, types []string, from, to time.Time, max int) ([]Event, bool, error) {
	if max < 1 {
		return nil, false, fmt.Errorf("%s: max %d", what, max)
	}
	out := []Event{}
	for len(out) < max {
		n := min(realmLoginPage, max-len(out))
		evs, err := c.eventsQuery(ctx, what, types, "", "", from, to, len(out), n)
		if err != nil {
			return nil, false, err
		}
		out = append(out, evs...)
		if len(evs) < n {
			return out, false, nil
		}
	}
	more, err := c.eventsQuery(ctx, what, types, "", "", from, to, len(out), 1)
	if err != nil {
		return out, true, nil // unknown beyond the cap: treat as more
	}
	return out, len(more) > 0, nil
}

// userIDRe is a Keycloak user id as the Hub passes it in a path.
var userIDRe = regexp.MustCompile(`^[A-Za-z0-9-]{1,64}$`)

// UsernameByID is the lowercase username of Keycloak user id; found
// false when Keycloak has no such user (404). Any other failure is an
// error.
func (c *Client) UsernameByID(ctx context.Context, id string) (name string, found bool, err error) {
	if !userIDRe.MatchString(id) {
		return "", false, fmt.Errorf("username by id: not a Keycloak user id")
	}
	tok, err := c.token(ctx)
	if err != nil {
		return "", false, err
	}
	u, err := c.api().GetUserByID(ctx, tok, Realm, url.PathEscape(id))
	if statusCode(err) == http.StatusNotFound {
		return "", false, nil
	}
	if err != nil {
		return "", false, opErr("read a user", err)
	}
	if u == nil || str(u.Username) == "" {
		// Only a 404 is "no such account": an answer without a name is
		// an unreadable one.
		return "", false, fmt.Errorf("read a user: Keycloak answered without a username")
	}
	return strings.ToLower(str(u.Username)), true, nil
}
