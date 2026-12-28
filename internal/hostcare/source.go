package hostcare

import (
	"context"
	"encoding/json"
	"time"
)

// State is what the Hub knows of a server's host care (contract §21.16).
type State string

const (
	Off        State = "off"        // no status file
	On         State = "on"         // a status at most StaleAfter old
	Stale      State = "stale"      // written_at older than StaleAfter
	Unreadable State = "unreadable" // any read or decode failure
	// OlderAgent is a worker whose agent has no host care routes.
	OlderAgent State = "older_agent"
)

// View is one server's host care as GET /api/servers/{id}/hostcare answers
// it (§21.16), without fresh_auth.
type View struct {
	Server string    `json:"server"`
	State  State     `json:"state"`
	Status *Status   `json:"status"`
	ReadAt time.Time `json:"read_at"`
	// Err is the error class behind Unreadable (no path, no file bytes).
	Err string `json:"-"`
	// PendingSettings and PendingRequest are the Hub's last-written
	// documents the status doesn't show yet.
	PendingSettings *Settings `json:"pending_settings"`
	PendingRequest  *Request  `json:"pending_request"`
	// LastOff, Zone and Windows are kubernetes only (§21.16).
	LastOff *OffRecord    `json:"last_off"`
	Zone    *string       `json:"zone"`
	Windows []WindowEntry `json:"windows"`
}

// MarshalJSON writes a nil Windows as [] (§21.16: never null).
func (v View) MarshalJSON() ([]byte, error) {
	type plain View
	if v.Windows == nil {
		v.Windows = []WindowEntry{}
	}
	return json.Marshal(plain(v))
}

// OffRecord says who turned a node's host care off, and when.
type OffRecord struct {
	Actor string    `json:"actor"`
	At    time.Time `json:"at"`
}

// WindowEntry is one entry of nodeadm's window log for a node (§20.2).
type WindowEntry struct {
	OnAt  *time.Time `json:"on_at"`
	OffAt *time.Time `json:"off_at"`
	Why   string     `json:"why"`
}

// Source reads one server's host care and hands it the writer's documents.
type Source interface {
	Status(ctx context.Context) (View, error)
	WriteSettings(ctx context.Context, s Settings) error
	WriteRequest(ctx context.Context, r Request) error
	// SettingsSeq is the seq of the last settings written for this server,
	// applied or not; 0 when there are none. The next save must be above it.
	SettingsSeq(ctx context.Context) (uint64, error)
	PushRunningOps(ctx context.Context, o RunningOps) error
}
