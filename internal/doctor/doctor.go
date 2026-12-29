// Package doctor is the Hub's doctor engine (contract §14.5–14.6): the
// finding model, fingerprints, mutes and a registry of checks. It is
// pure: checks judge an Inputs snapshot the Hub gathers and never change
// anything (fixes are previewed and applied by the Hub). Findings name
// instances, folders and paths, never secrets.
package doctor

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/netip"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/portcullis/hub/internal/domains"
	"github.com/portcullis/hub/internal/folderfix"
	"github.com/portcullis/hub/internal/templates"
	"github.com/portcullis/hub/internal/uiroute"
)

// Severity of a finding (contract §14.5).
type Severity string

const (
	Problem Severity = "problem"
	Warning Severity = "warning"
	Info    Severity = "info"
)

// rank orders severities: Problem first.
func (s Severity) rank() int {
	switch s {
	case Problem:
		return 0
	case Warning:
		return 1
	case Info:
		return 2
	}
	return 3
}

// FixClass is how a finding is fixed (contract §14.6).
type FixClass string

const (
	FixOneClick FixClass = "one_click"
	FixExplain  FixClass = "explain"
	FixLink     FixClass = "link"
	FixNone     FixClass = ""
)

// Link opens the settings panel at an option, or (Tab set, contract
// §14.5 NEW) a tab of the instance — today only "ai" (TabAI).
type Link struct {
	Instance string `json:"instance"`
	Option   string `json:"option"`
	Tab      string `json:"tab,omitempty"`
	// Page: a Hub page off the instance pages (links.go's Page*; then
	// Instance, Option and Tab are empty).
	Page string `json:"page,omitempty"`
	// Open: the new-UI route and its label, set by Run from the validated
	// parts (links.go route, then openOf); the only link field answered,
	// always set (finishLink drops a link without one).
	Open uiroute.Link `json:"open"`
}

// Finding is one thing the doctor found.
type Finding struct {
	FP        string   `json:"fp"`
	Kind      string   `json:"kind"`
	Severity  Severity `json:"severity"`
	Title     string   `json:"title"`
	Why       string   `json:"why"`
	Fix       string   `json:"fix_text,omitempty"`
	Instances []string `json:"instances,omitempty"`
	Folders   []string `json:"folders,omitempty"`
	Paths     []string `json:"paths,omitempty"`
	// Domains: the domain names a DNS finding concerns (DNS hardening).
	Domains []string `json:"domains,omitempty"`
	// Persons: the people a finding is for (VPN: vpn_expiring's owner).
	Persons []string `json:"persons,omitempty"`
	Class   FixClass `json:"fix_class,omitempty"`
	FixKind string   `json:"fix_kind,omitempty"`
	// MoreFixes: other one-click fixes the finding offers besides FixKind
	// (folder_owner: undo_folder while the folder has a last apply); the
	// Hub's PreviewFix / ApplyFix pick one with the param "fix".
	MoreFixes []string `json:"more_fix_kinds,omitempty"`
	// Fixes describe FixKind then MoreFixes (one_click only): label and
	// parameters (fixes.go), set by Run.
	Fixes   []FixSpec `json:"fixes,omitempty"`
	Steps   []string  `json:"steps,omitempty"` // explain-only instructions
	Link    *Link     `json:"link,omitempty"`
	Partial bool      `json:"partial,omitempty"`
	// Dismiss: people the finding lists who an administrator dismisses
	// once handled (POST /api/instances/{id}/ai/dismiss; T27).
	Dismiss []Dismiss `json:"dismiss,omitempty"`
	// Inputs is the digest of what produced the finding; Run folds the
	// severity in, so a mute never hides a finding whose severity rose.
	Inputs string `json:"-"`
	// Token is the finding as it was reported (its inputs digest,
	// opaque): a mute carries it back and is refused when the finding
	// changed since (H8).
	Token string `json:"token"`
	Muted *Mute  `json:"muted,omitempty"`
	// OpInProgress: an operation running on what the finding concerns
	// (an instance, a shared folder, a domain), so the finding may clear
	// when it ends. The Hub sets it after Run (hub.noteRunningOps); it is
	// never in the digest: severity, mutes and the token are unchanged.
	OpInProgress *OpInProgress `json:"op_in_progress,omitempty"`
	// FromScan: judged from the cached disk scans (a scan-based check, or
	// a same-fp finding one of them fed), so it only changes after the
	// next scan. Set by Run; never in JSON.
	FromScan bool `json:"-"`
}

// OpInProgress is a running operation a finding names (Finding.OpInProgress).
type OpInProgress struct {
	ID   string `json:"id"`   // the op id
	Kind string `json:"kind"` // the op: update, backup, restore, create, db_upgrade, …
	// Key: the op record's key (an instance id, _folder.<id>,
	// _domain.<name>); Instance: the instance id of an instance's op (its
	// progress panel opens on it).
	Key      string `json:"key"`
	Instance string `json:"instance,omitempty"`
	// Target: what it acts on, in words (the instance's name, "shared
	// folder <name>", "domain <name>"); Open: where a non-instance op
	// lives in the Hub (nil for an instance's).
	Target string        `json:"target"`
	Open   *uiroute.Link `json:"open,omitempty"`
	// Others: how many more running operations the finding matches (only
	// the first is named).
	Others int `json:"others,omitempty"`
	// Rescan: the finding comes from the cached disk scans: it changes
	// only after the next scan, not when the operation ends.
	Rescan bool `json:"rescan,omitempty"`
}

// Dismiss is one dismissable person of a finding.
type Dismiss struct {
	Instance  string `json:"instance"`
	Companion string `json:"companion"`
	User      string `json:"user"`
}

// Mute is an admin's mute of a finding: it holds while the finding's
// inputs digest equals Inputs.
type Mute struct {
	Reason string    `json:"reason"`
	Actor  string    `json:"actor"`
	At     time.Time `json:"at"`
	Inputs string    `json:"-"`
}

// PathIn is one host directory an enabled instance mounts (the Hub's
// PathUsage, copied field by field).
type PathIn struct {
	// Server: the instance's server ("" = the primary, L1).
	Server                                                                                                      string
	Instance, Key, Label, HostPath, Service, Mount, Access, Source, Folder, Subpath, JoinsGroup, UIDEnv, GIDEnv string
	UID, GID                                                                                                    int
	GIDs                                                                                                        []int
	OwnerKnown, Writes, ReadOnly, MustOwn, Declared                                                             bool
	// PersonTree: a per-person tree (folder.runs_as gid_from, F34): never
	// a shared_path or folder_owner subject.
	PersonTree bool
	Checks     []templates.Check
}

// PathIn sources (the Hub's PathSource*).
const (
	SourceSetting        = "setting"
	SourceFolder         = "folder"
	SourceCustomOverride = "custom_override"
)

// FolderIn is a shared folder and its uses.
type FolderIn struct {
	// Server: the folder's server ("" = the primary).
	Server         string
	ID, Name, Path string
	GID            int
	Uses           []PathIn
	LastApply      *time.Time
}

// PortIn is a published port of an enabled instance (Task 10): a
// template port as set in Settings, or a custom-override port (Custom;
// Key and Label those of the template port with the same service and
// container port, LanOnly from it). Port is the host port (a range's
// first), Bind the host address as written ("" = all interfaces).
type PortIn struct {
	// Server: the server the instance runs on ("" = the primary): the
	// bind is judged against that server's Local networks.
	Server                              string
	Instance, Key, Label, Service, Bind string
	Port, PortEnd, Container            int
	Protocol                            string
	LanOnly, HostNetwork, Custom        bool
}

// RowIn is one bound row of a per-person option. Exists: the row's group
// id still names that group; Members: how many of the instance's
// population are in it (-1: unknown, the directory is unavailable).
type RowIn struct {
	Group   string
	GroupID int
	Exists  bool
	Members int
}

// PersonIn is a per-person option of an enabled instance.
type PersonIn struct {
	Instance, Key, Label, DefaultDisplay string
	Rows                                 []RowIn
	Requires                             *templates.Check
}

// ChangeIn is a recorded folder_changed state (the post-start probe
// found a folder's root or subpath changed).
type ChangeIn struct {
	Instance, Key, Folder, Subpath, Detail string
	At                                     time.Time
}

// ScanIn is a cached disk scan (Task 11): of a shared folder (Folder)
// or a hand-typed host path (Folder ""). Principals are the identities
// the scan judged (their Name: the instance id, or "<instance>.<n>" when
// one instance has several); Err: the scan failed (Report nil).
type ScanIn struct {
	At         time.Time
	Report     *folderfix.Report
	Target     string
	Folder     string
	Principals []folderfix.Principal
	Err        string
	// Tree: a per-person tree's top-level scan (its Children only; the
	// folder checks never judge it).
	Tree bool
}

// RuntimeIn is what a running container's processes hold (Task 11, the
// runtime gid check): every gid of their Gid: and Groups: lines; Err: the
// container couldn't be read (no GIDs; an Info finding).
type RuntimeIn struct {
	Instance, Service, Container string
	GIDs                         []int
	Err                          string
	// PIDsRead / PIDsTotal: the processes read and listed (Total > Read:
	// a partial check, an Info).
	PIDsRead, PIDsTotal int
	// At: when the gids were read (the Hub drops entries of instances
	// started since).
	At time.Time
	// Memory / PidsLimit: the container's inspected limits (0 = none);
	// WantMemory / WantPids: its compose sets mem_limit / pids_limit
	// (limits_not_enforced, rootless Podman). An entry without them
	// (cached before) is not checked.
	Memory, PidsLimit    int64
	WantMemory, WantPids bool
}

// Inputs is everything the checks judge (enabled instances only).
type Inputs struct {
	Now           time.Time
	BindRoots     []string
	Folders       []FolderIn
	Paths         []PathIn
	Ports         []PortIn
	Person        []PersonIn
	Changes       []ChangeIn
	LocalNetworks []netip.Prefix
	// ServerLocalNetworks: a worker's Local networks (server id → its
	// list; a port on a worker missing here is judged by loopback only).
	ServerLocalNetworks map[string][]netip.Prefix
	// ServerBindRoots: a worker's folder roots (server id → its
	// /v1/info bind roots; unknown = none).
	ServerBindRoots map[string][]string
	// NotLocal: ranges that are never a LAN whatever the Local networks
	// say (L3: the link subnet, the built-in VPN subnet).
	NotLocal []RangeIn
	// Domain is the main domain, DomainAddrs its A / AAAA records;
	// DomainErr: the lookup failed (nothing escalates on it).
	Domain      string
	DomainAddrs []netip.Addr
	DomainErr   bool
	Scans       map[string]ScanIn // by cleaned host path
	Runtime     []RuntimeIn       // enabled instances' running containers (cached with the scans)
	// Unverifiable: active file-sharing credentials whose holder LLDAP
	// lists with an empty uuid — the holder check can't tell a re-created
	// account (contract §13.16, F31; plan 3 Task 11 raises the Problem
	// unverifiable_account "can't verify <user>'s account"). nil with the
	// directory unavailable.
	Unverifiable []UnverifiableIn
	// FileSharing: the file-sharing instances (filesharing.go).
	FileSharing []FileSharingIn
	// Records: stored records the Hub doesn't deliver (records.go).
	Records []RecordIn
	// AI: the companions the AI checks judge (ai.go, plan 4 Task 20).
	AI []AIIn
	// SignInMDS: the FIDO list is unavailable (signin.go; nil = fine).
	SignInMDS *SignInMDSIn
	// DNS: the cached DNS plans of every added domain (dns.go); nil =
	// they couldn't be read (the domains service unreachable or
	// disabled): no DNS findings and Report.DNSUnavailable. DNSMain: the
	// main domain's read-only plan.
	DNS     []domains.Plan
	DNSMain *domains.Plan
	// Engine: the container engine (engine.go, rootless Podman; nil = no
	// guard: the engine kinds never fire).
	Engine *EngineIn
	// Kube is the cluster guard's state (nil: not Kubernetes).
	Kube *KubeIn
	// HA: the HA kinds' inputs (ha.go; nil: not Kubernetes, none fire).
	HA *HAIn
	// Mesh: the node mesh's push state (mesh.go; nil: not Kubernetes).
	Mesh *MeshIn
	// Published: the published documents' problems (publish.go; nil:
	// none fire).
	Published *PublishedIn
	// Servers: the worker servers' state (nil: nothing to report).
	Servers *ServersIn
	// VPN: the VPN kinds' inputs (vpn.go; nil = none fire).
	VPN *VPNIn
	// SignInTOTP: the authenticator-app kinds' inputs (signin_totp.go;
	// nil = they couldn't be gathered: none fire).
	SignInTOTP *SignInTOTPIn
	// SignInAccounts: the Keycloak-local accounts and the directory's
	// people (signin_accounts.go; nil = they couldn't be gathered: none
	// fire).
	SignInAccounts *SignInAccountsIn
	// Mail: the mail kinds' inputs (mail.go; nil = PORTCULLIS_MAIL off:
	// none fire; Unavailable: mailctl couldn't be read, no mail findings
	// and Report.MailUnavailable).
	Mail *MailIn
	// Databases: every instance's declared database services whose state
	// fires a database kind (§13.19).
	Databases []DatabaseIn
	// Updates are the app-update kinds' inputs (§11.12).
	Updates []UpdateIn
	// MailSendersUnwired: the enabled instances whose template has
	// mail_sender while no provider is wired or mail is off (§19.14).
	MailSendersUnwired []string
	// SSH: the SSH access kinds' inputs (ssh.go; nil = none fire).
	SSH *SSHIn
	// Usage / Storage: the usage kinds' inputs (usage.go; nil = none
	// fire).
	Usage   *UsageIn
	Storage *StorageIn
}

// UnverifiableIn is one active credential the holder check can't verify
// (the holder's current LLDAP uuid is empty).
type UnverifiableIn struct {
	Instance string
	Key      string
	User     string
}

// Check is one kind of check.
type Check interface {
	Kind() string
	Run(in *Inputs) []Finding
}

// scanCheck is a check that judges the cached disk scans (Inputs.Scans):
// its findings are FromScan.
type scanCheck interface {
	FromScan() bool
}

// scanBased: c's findings come from the cached disk scans.
func scanBased(c Check) bool {
	s, ok := c.(scanCheck)
	return ok && s.FromScan()
}

// keep is the finding Run keeps of a same-fp pair: old (seen: there was
// one) or f, the more severe, old on a tie; FromScan when either is.
func keep(old Finding, seen bool, f Finding) Finding {
	if !seen {
		return f
	}
	k := old
	if f.Severity.rank() < old.Severity.rank() {
		k = f
	}
	k.FromScan = old.FromScan || f.FromScan
	return k
}

var (
	regMu    sync.RWMutex
	registry []Check
)

// Register adds a check. The built-ins register in init(); later
// projects add their own. Several checks may share a kind (and a
// fingerprint: Run keeps the most severe).
func Register(c Check) {
	regMu.Lock()
	defer regMu.Unlock()
	registry = append(registry, c)
}

// checks is a copy of the registry.
func checks() []Check {
	regMu.RLock()
	defer regMu.RUnlock()
	return append([]Check(nil), registry...)
}

// Kinds is the check catalogue: every registered kind, sorted, once
// each (the Portcullis MCP's portcullis://doctor/checks resource).
func Kinds() []string {
	seen := map[string]bool{}
	var out []string
	for _, c := range checks() {
		if k := c.Kind(); !seen[k] {
			seen[k] = true
			out = append(out, k)
		}
	}
	sort.Strings(out)
	return out
}

// Fingerprint is the first 16 hex digits of sha256(kind \x00 subjects
// sorted and joined by \x00): stable across runs and subject order.
func Fingerprint(kind string, subjects ...string) string {
	s := append([]string(nil), subjects...)
	sort.Strings(s)
	sum := sha256.Sum256([]byte(kind + "\x00" + strings.Join(s, "\x00")))
	return hex.EncodeToString(sum[:])[:16]
}

// Digest is the sha256 hex of v's canonical JSON (encoding/json sorts
// map keys).
func Digest(v any) string {
	b, err := json.Marshal(v)
	if err != nil {
		b = []byte(err.Error())
	}
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

// Report is the doctor's answer.
type Report struct {
	Findings []Finding        `json:"findings"` // sorted: severity, title, fp
	Counts   map[Severity]int `json:"counts"`   // unmuted only
	Muted    int              `json:"muted"`
	Scans    []ScanSummary    `json:"scans"`
	// DNSUnavailable: the DNS inputs couldn't be read, or some plan's
	// lookups failed (dnsPartial), so the DNS checks didn't (fully) run (a
	// field, not a finding: a clean report never hides it).
	DNSUnavailable bool `json:"dns_unavailable,omitempty"`
	// MailUnavailable: mail is on but mailctl couldn't be read, so the
	// mail checks didn't run (contract §14.5, like dns_unavailable).
	MailUnavailable bool `json:"mail_unavailable,omitempty"`
	// OpsRunning: how many operations are running Hub-wide (the Live
	// page's list; the Hub sets it after Run, 0 when the lookup failed).
	OpsRunning int `json:"ops_running,omitempty"`
}

// ScanSummary is one cached disk scan.
type ScanSummary struct {
	Target  string    `json:"target"`
	At      time.Time `json:"at"`
	Partial bool      `json:"partial"`
	Entries int64     `json:"entries"`
}

// Run runs every registered check on in and applies mutes (by
// fingerprint, only while the inputs digest matches).
func Run(in *Inputs, mutes map[string]Mute) Report {
	byFP := map[string]Finding{}
	digests := map[string][]string{} // fp → every same-fp finding's digest
	for _, c := range checks() {
		for _, f := range c.Run(in) {
			if f.Kind == "" {
				f.Kind = c.Kind()
			}
			if f.FP == "" {
				f.FP = Fingerprint(f.Kind, f.Title)
			}
			f.Inputs = Digest([]string{string(f.Severity), f.Inputs})
			f.Muted = nil
			f.FromScan = scanBased(c)
			digests[f.FP] = append(digests[f.FP], f.Inputs)
			old, seen := byFP[f.FP]
			byFP[f.FP] = keep(old, seen, f)
		}
	}
	// Same-fp findings fold every digest into the kept one (H11 M3): new
	// evidence from a dropped one (runtime gid_collision under a static
	// one) lifts a mute too. A lone finding keeps its own.
	for fp, ds := range digests {
		if len(ds) > 1 {
			f := byFP[fp]
			sort.Strings(ds)
			f.Inputs = Digest(ds)
			byFP[fp] = f
		}
	}
	r := Report{Findings: make([]Finding, 0, len(byFP)), Counts: map[Severity]int{Problem: 0, Warning: 0, Info: 0}, Scans: []ScanSummary{},
		DNSUnavailable: in.DNS == nil || dnsPartial(in), MailUnavailable: in.Mail != nil && in.Mail.Unavailable}
	for _, f := range byFP {
		finishLink(&f)
		finishFixes(&f)
		f.Token = f.Inputs
		if m, ok := mutes[f.FP]; ok && m.Inputs == f.Inputs {
			m := m
			f.Muted = &m
			r.Muted++
		} else {
			r.Counts[f.Severity]++
		}
		r.Findings = append(r.Findings, f)
	}
	sort.Slice(r.Findings, func(i, j int) bool {
		a, b := r.Findings[i], r.Findings[j]
		if a.Severity.rank() != b.Severity.rank() {
			return a.Severity.rank() < b.Severity.rank()
		}
		if a.Title != b.Title {
			return a.Title < b.Title
		}
		return a.FP < b.FP
	})
	for _, s := range in.Scans {
		sum := ScanSummary{Target: s.Target, At: s.At}
		if s.Report != nil {
			sum.Partial, sum.Entries = s.Report.Partial, s.Report.Entries
		}
		r.Scans = append(r.Scans, sum)
	}
	sort.Slice(r.Scans, func(i, j int) bool { return r.Scans[i].Target < r.Scans[j].Target })
	return r
}
