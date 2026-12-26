package directory

import (
	"regexp"
	"strings"
	"time"
)

// HistoryEntry is an audit entry plus what the Hub reads from its action,
// target and detail (contract §9.5): the old UI's history regexes, once,
// on the server, so the new UI parses nothing. The audit log isn't
// changed: the fields are read on every GET.
type HistoryEntry struct {
	AuditEntry
	// Kind is the action when the Hub knows how to read it, else "" (and
	// nothing else is parsed: the UI shows action and target).
	Kind    string `json:"kind,omitempty"`
	Subject string `json:"subject,omitempty"` // the person the entry is about
	Group   string `json:"group,omitempty"`
	Until   string `json:"until,omitempty"`   // RFC 3339; "" for never or none
	Reason  string `json:"reason,omitempty"`  // group.exception add: the reason; group.add_member/remove_member: why the Hub did it ("account deleted")
	Include *bool  `json:"include,omitempty"` // group.exception add: added (true) or kept out (false)
	Joined  *bool  `json:"joined,omitempty"`  // group.sync: joined (+) or left (-)
	Cause   string `json:"cause,omitempty"`   // group.sync: rule | exception | exception_expired | membership_expired | reverted
	Rule    string `json:"rule,omitempty"`    // group.rule: the rule text
	Op      string `json:"op,omitempty"`      // group.rule: set | manual | convert; group.exception: add | remove; group.allow_any_field: on | off
}

// historyKinds are the actions ParseHistory reads.
var historyKinds = map[string]bool{
	"group.sync": true, "group.exception": true, "group.rule": true, "group.add_member": true,
	"group.remove_member": true, "group.expiry": true, "group.allow_any_field": true,
	"group.create": true, "group.delete": true, "group.convert_preview": true,
	"user.create": true, "user.update": true, "user.details": true, "user.invite": true,
	"user.password": true, "user.remove_passkeys": true, "user.remove_authenticators": true,
	"user.require_passkey": true, "user.clear_actions": true, "user.delete": true,
	"user.email_verified": true,
}

var (
	histExceptionAdd = regexp.MustCompile(`^add user=(\S*) include=(true|false) until=(\S+) reason=([\s\S]*)$`)
	histUserField    = regexp.MustCompile(`^(?:add |remove )?user=(\S+)`)
	histUserUntil    = regexp.MustCompile(`^user=(\S+) until=(\S+)`)
	histConvert      = regexp.MustCompile(`^convert rule=([\s\S]*?)(?: keep=\S*)?(?: \(stale review\))?$`)
	histRule         = regexp.MustCompile(`^rule=([\s\S]*)$`)
	// histMember is a member change's plain detail: "bob", or the Hub's
	// own "bob (account created|account deleted|<cause>)".
	histMember = regexp.MustCompile(`^(\S+)(?: \(([^()]*)\))?$`)
)

// histDetail is d without the "; confirmation <id>" an AI change appends
// (Actor.AuditDetail), so the confirmation never reads as part of a reason
// or a name. ParseHistory calls it on via=ai entries only: anyone's own
// text may hold the same words.
func histDetail(d string) string {
	if id, ok := strings.CutPrefix(d, "confirmation "); ok && id != "" && !strings.Contains(id, " ") {
		return ""
	}
	if i := strings.LastIndex(d, "; confirmation "); i >= 0 {
		if id := d[i+len("; confirmation "):]; id != "" && !strings.Contains(id, " ") {
			return d[:i]
		}
	}
	return d
}

// histCauses are group.sync's causes (the detail after its + or -).
var histCauses = map[string]string{
	"rule": "rule", "exception": "exception", "exception expired": "exception_expired",
	"membership expired": "membership_expired", "reverted: outside change": "reverted",
}

// histUntil is an until of a detail as RFC 3339, "" for never or a value
// that isn't a time.
func histUntil(s string) string {
	if t, err := time.Parse(time.RFC3339, s); err == nil {
		return t.UTC().Format(time.RFC3339)
	}
	return ""
}

func boolp(b bool) *bool { return &b }

// ParseHistory reads e's action, target and detail into a HistoryEntry
// (the old directory.js historyWords / personHistoryWords cases). e's
// own fields are unchanged.
func ParseHistory(e AuditEntry) HistoryEntry {
	h := HistoryEntry{AuditEntry: e}
	if !historyKinds[e.Action] {
		return h
	}
	h.Kind = e.Action
	d := e.Detail
	if e.Via == ViaAI {
		d = histDetail(d)
	}
	if !strings.HasPrefix(e.Action, "group.") {
		h.Subject = e.Target
		return h
	}
	// A group entry's target is the group, or "group:user" (sync).
	h.Group = e.Target
	if i := strings.LastIndex(e.Target, ":"); i >= 0 {
		h.Group, h.Subject = e.Target[:i], e.Target[i+1:]
	}
	switch e.Action {
	case "group.sync":
		if d != "" && (d[0] == '+' || d[0] == '-') {
			h.Joined = boolp(d[0] == '+')
			h.Cause = histCauses[d[1:]]
		}
	case "group.exception":
		if m := histExceptionAdd.FindStringSubmatch(d); m != nil {
			h.Op, h.Subject, h.Include, h.Until, h.Reason = "add", m[1], boolp(m[2] == "true"), histUntil(m[3]), m[4]
		} else if m := histUserField.FindStringSubmatch(d); m != nil && strings.HasPrefix(d, "remove ") {
			h.Op, h.Subject = "remove", m[1]
		}
	case "group.rule":
		if d == "manual" {
			h.Op = "manual"
		} else if m := histConvert.FindStringSubmatch(d); m != nil {
			h.Op, h.Rule = "convert", m[1]
		} else if m := histRule.FindStringSubmatch(d); m != nil {
			h.Op, h.Rule = "set", m[1]
		}
	case "group.add_member", "group.expiry":
		if m := histUserUntil.FindStringSubmatch(d); m != nil {
			h.Subject, h.Until = m[1], histUntil(m[2])
		} else if m := histMember.FindStringSubmatch(d); m != nil && e.Action == "group.add_member" && !strings.Contains(m[1], "=") {
			h.Subject, h.Reason = m[1], m[2]
		}
	case "group.remove_member":
		if m := histMember.FindStringSubmatch(d); m != nil && !strings.Contains(m[1], "=") {
			h.Subject, h.Reason = m[1], m[2]
		}
	case "group.allow_any_field":
		h.Op = "off"
		if strings.HasPrefix(d, "allow=true") {
			h.Op = "on"
		}
	}
	return h
}

// ParseHistoryAll is ParseHistory of each entry, in order.
func ParseHistoryAll(entries []AuditEntry) []HistoryEntry {
	out := make([]HistoryEntry, len(entries))
	for i, e := range entries {
		out[i] = ParseHistory(e)
	}
	return out
}
