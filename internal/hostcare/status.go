package hostcare

import (
	"math"
	"regexp"
	"time"
	"unicode/utf8"
)

// Status is §21.6's status document (hostcare → readers). A pointer field
// is one the contract allows to be null; every other key is never null.
type Status struct {
	V             int            `json:"v"`
	Server        string         `json:"server"`
	Carrier       string         `json:"carrier"`
	WrittenAt     time.Time      `json:"written_at"`
	Version       string         `json:"version"`
	TZ            string         `json:"tz"`
	BootID        string         `json:"boot_id"`
	UptimeSeconds uint64         `json:"uptime_seconds"`
	OS            StatusOS       `json:"os"`
	Settings      StatusSettings `json:"settings"`
	Updates       StatusUpdates  `json:"updates"`
	Reboot        StatusReboot   `json:"reboot"`
	Checks        []Check        `json:"checks"`
	Kernel        Kernel         `json:"kernel"`
	Fixes         []Fix          `json:"fixes"`
	Maintenance   *Maintenance   `json:"maintenance"`
}

// StatusOS is a status's os block.
type StatusOS struct {
	ID         string  `json:"id"`
	VersionID  string  `json:"version_id"`
	PrettyName string  `json:"pretty_name"`
	Family     string  `json:"family"`
	EOLDate    *string `json:"eol_date"` // YYYY-MM-DD
	EOLState   string  `json:"eol_state"`
	NextStep   *string `json:"next_step"`
}

// StatusSettings is a status's settings block.
type StatusSettings struct {
	Source    string     `json:"source"`
	Seq       *uint64    `json:"seq"`
	Effective *Effective `json:"effective"`
	Refused   *Refused   `json:"refused"`
}

// Effective is the settings content the host applies (§21.3 "Content").
type Effective struct {
	Mode      string `json:"mode"`
	Window    Window `json:"window"`
	GraceDays int    `json:"grace_days"`
	Updates   string `json:"updates"`
}

// Refused is the last refused settings file.
type Refused struct {
	Seq *uint64 `json:"seq"`
	Why string  `json:"why"`
}

// StatusUpdates is a status's updates block.
type StatusUpdates struct {
	Tool            string     `json:"tool"`
	SecurityPending uint64     `json:"security_pending"`
	OtherPending    uint64     `json:"other_pending"`
	Held            []Held     `json:"held"`
	CheckedAt       *time.Time `json:"checked_at"`
	AutoLastRunAt   *time.Time `json:"auto_last_run_at"`
	AutoLastResult  string     `json:"auto_last_result"`
}

// Held is a held runtime package.
type Held struct {
	Name      string `json:"name"`
	Candidate string `json:"candidate"`
}

// StatusReboot is a status's reboot block.
type StatusReboot struct {
	Required      bool        `json:"required"`
	Since         *time.Time  `json:"since"`
	Reasons       []string    `json:"reasons"`
	RunningKernel *string     `json:"running_kernel"`
	NewestKernel  *string     `json:"newest_kernel"`
	Services      []string    `json:"services"`
	WindowNext    *WindowNext `json:"window_next"`
	Scheduled     *Scheduled  `json:"scheduled"`
	Postponed     *Postponed  `json:"postponed"`
	Hold          *Hold       `json:"hold"`
	Last          *LastReboot `json:"last"`
	Request       *RequestRef `json:"request"`
}

// WindowNext is the next window.
type WindowNext struct {
	Start time.Time `json:"start"`
	End   time.Time `json:"end"`
}

// Scheduled is the scheduled reboot.
type Scheduled struct {
	At          time.Time  `json:"at"`
	Kind        string     `json:"kind"`
	AnnouncedAt *time.Time `json:"announced_at"`
	SignInDown  bool       `json:"sign_in_down"`
}

// Postponed says why the reboot waits.
type Postponed struct {
	At     time.Time  `json:"at"`
	Until  *time.Time `json:"until"`
	Reason string     `json:"reason"`
	Text   string     `json:"text"`
}

// Hold is the boot-loop hold.
type Hold struct {
	Since time.Time `json:"since"`
	Why   string    `json:"why"`
}

// LastReboot is the last reboot.
type LastReboot struct {
	At     time.Time `json:"at"`
	By     string    `json:"by"`
	Result string    `json:"result"`
	Detail string    `json:"detail"`
}

// RequestRef is the state of the last reboot request.
type RequestRef struct {
	ID    string `json:"id"`
	Kind  string `json:"kind"`
	State string `json:"state"`
	Text  string `json:"text"`
}

// Check is one entry of the checks list.
type Check struct {
	ID       string   `json:"id"`
	Severity string   `json:"severity"`
	Text     string   `json:"text"`
	Value    *float64 `json:"value"`
}

// Kernel is a status's kernel block.
type Kernel struct {
	Groups  []KernelGroup `json:"groups"`
	Dropped uint64        `json:"dropped"`
	Since   time.Time     `json:"since"`
}

// KernelGroup is one kernel error group.
type KernelGroup struct {
	ID          string    `json:"id"`
	Category    string    `json:"category"`
	Subject     string    `json:"subject"`
	ContainerID *string   `json:"container_id"`
	Severity    string    `json:"severity"`
	Count       uint64    `json:"count"`
	FirstAt     time.Time `json:"first_at"`
	LastAt      time.Time `json:"last_at"`
	Sample      string    `json:"sample"`
}

// Fix is one automatic fix's last outcome.
type Fix struct {
	ID         string    `json:"id"`
	At         time.Time `json:"at"`
	Result     string    `json:"result"`
	Detail     *string   `json:"detail"`
	FreedBytes *uint64   `json:"freed_bytes"`
}

// Maintenance is a kubernetes node's maintenance window state.
type Maintenance struct {
	State string     `json:"state"`
	Until *time.Time `json:"until"`
	Why   *string    `json:"why"`
}

var (
	reWorker   = regexp.MustCompile(`^[a-z][a-z0-9-]{0,30}$`)
	reNode     = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$`)
	reVersion  = regexp.MustCompile(`^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$`)
	reTZ       = regexp.MustCompile(`^[A-Za-z0-9_+/-]{1,64}$`)
	reOSID     = regexp.MustCompile(`^[a-z0-9._-]{1,32}$`)
	reOSVer    = regexp.MustCompile(`^[0-9A-Za-z._-]{1,32}$`)
	rebootWhys = []string{"kernel", "reboot_required_file", "needs_restarting", "services", "runtime_packages"}
	checkIDs   = []string{"run", "disk_root", "disk_data", "boot_space", "time_sync", "failed_units", "os_eol", "reboot_pending", "updates_tool"}
)

// reToken: §21.18's shape of an informational value a reader doesn't
// know (kept raw, shown as unknown, never as ok).
var reToken = regexp.MustCompile(`^[a-z][a-z0-9_-]{0,63}$`)

// open: an informational enum (§21.18): one of vals or an unknown token.
// Decision fields (carrier, settings content, last.result, maintenance
// state) stay oneOf.
func open(s string, vals ...string) bool { return oneOf(s, vals...) || reToken.MatchString(s) }

// KnownSeverity: a check's or kernel group's severity when this reader
// knows it; an unknown one reads as a warning, never as ok.
func KnownSeverity(s string) string {
	if oneOf(s, "ok", "note", "warning", "critical") {
		return s
	}
	return "warning"
}

func oneOf(s string, vals ...string) bool {
	for _, v := range vals {
		if s == v {
			return true
		}
	}
	return false
}

// chars is a "≤ n" bound: Unicode scalar values (§21.1).
func chars(s string, n int) bool { return utf8.RuneCountInString(s) <= n }

func optChars(s *string, n int) bool { return s == nil || chars(*s, n) }

func optTime(t *time.Time) bool { return t == nil || validTime(*t) }

// printable is ≤ n bytes of printable ASCII (0x20–0x7E).
func printable(s string, n int) bool {
	if len(s) > n {
		return false
	}
	for i := 0; i < len(s); i++ {
		if s[i] < 0x20 || s[i] > 0x7e {
			return false
		}
	}
	return true
}

// validSample: ≤ 200 characters of printable ASCII plus the redaction mark
// … (U+2026). Readers don't police the redaction itself.
func validSample(s string) bool {
	if !chars(s, 200) {
		return false
	}
	for _, r := range s {
		if (r < 0x20 || r > 0x7e) && r != '…' {
			return false
		}
	}
	return true
}

// validServer is §21.2's server rule for the carrier.
func validServer(carrier, server string) bool {
	switch carrier {
	case "primary":
		return server == "primary"
	case "worker":
		return reWorker.MatchString(server) && server[len(server)-1] != '-' && server != "primary"
	case "kubernetes":
		return reNode.MatchString(server)
	}
	return false
}

// Validate applies §21.6's value rules, then its two cross-field rules
// (os.next_step against eol_state, maintenance against carrier).
func (s Status) Validate() error {
	if s.V != 1 {
		return fault("bad_version")
	}
	if !oneOf(s.Carrier, "primary", "worker", "kubernetes") {
		return fault("bad_carrier")
	}
	if !validServer(s.Carrier, s.Server) {
		return fault("bad_server")
	}
	if !validTime(s.WrittenAt) {
		return fault("bad_time")
	}
	if len(s.Version) > 32 || !reVersion.MatchString(s.Version) {
		return fault("bad_version")
	}
	if !reTZ.MatchString(s.TZ) {
		return fault("bad_tz")
	}
	if !reHex32.MatchString(s.BootID) {
		return fault("bad_boot_id")
	}
	if s.UptimeSeconds > maxSafe {
		return fault("bad_uptime_seconds")
	}
	for _, check := range []func() error{s.OS.validate, s.Settings.validate, s.Updates.validate, s.Reboot.validate, s.validateChecks, s.Kernel.validate, s.validateFixes, s.validateMaintenance} {
		if err := check(); err != nil {
			return err
		}
	}
	// The cross-field checks.
	if (s.OS.NextStep == nil) != (s.OS.EOLState == "supported") {
		return fault("bad_next_step")
	}
	if (s.Maintenance != nil) != (s.Carrier == "kubernetes") {
		return fault("bad_maintenance")
	}
	return nil
}

func (o StatusOS) validate() error {
	switch {
	case !reOSID.MatchString(o.ID):
		return fault("bad_id")
	case !reOSVer.MatchString(o.VersionID):
		return fault("bad_version_id")
	case !printable(o.PrettyName, 128):
		return fault("bad_pretty_name")
	case !open(o.Family, "debian", "ubuntu", "fedora", "rhel"):
		return fault("bad_family")
	}
	if o.EOLDate != nil {
		if _, _, _, ok := civilDate(*o.EOLDate); !ok {
			return fault("bad_eol_date")
		}
	}
	if !open(o.EOLState, "supported", "soon", "past", "unknown") {
		return fault("bad_eol_state")
	}
	if !optChars(o.NextStep, 200) {
		return fault("bad_next_step")
	}
	return nil
}

func (s StatusSettings) validate() error {
	if !open(s.Source, "hub", "cli", "nodeadm", "none") {
		return fault("bad_source")
	}
	if s.Seq != nil && *s.Seq > maxSafe {
		return fault("bad_seq")
	}
	if e := s.Effective; e != nil {
		if err := validateContent(e.Mode, e.Window, e.GraceDays, e.Updates); err != nil {
			return err
		}
	}
	if r := s.Refused; r != nil {
		if r.Seq != nil && *r.Seq > maxSafe {
			return fault("bad_seq")
		}
		if !open(r.Why, "invalid", "seq_not_newer", "unreadable", "owner", "too_large") {
			return fault("bad_why")
		}
	}
	return nil
}

func (u StatusUpdates) validate() error {
	switch {
	case !open(u.Tool, "unattended-upgrades", "dnf-automatic"):
		return fault("bad_tool")
	case u.SecurityPending > maxSafe:
		return fault("bad_security_pending")
	case u.OtherPending > maxSafe:
		return fault("bad_other_pending")
	case len(u.Held) > 32:
		return fault("bad_held")
	}
	for _, h := range u.Held {
		if !chars(h.Name, 64) {
			return fault("bad_name")
		}
		if !chars(h.Candidate, 128) {
			return fault("bad_candidate")
		}
	}
	switch {
	case !optTime(u.CheckedAt), !optTime(u.AutoLastRunAt):
		return fault("bad_time")
	case !open(u.AutoLastResult, "ok", "failed", "unknown"):
		return fault("bad_auto_last_result")
	}
	return nil
}

func (r StatusReboot) validate() error {
	if !optTime(r.Since) {
		return fault("bad_time")
	}
	// reasons: no value twice; the known ones a subset of rebootWhys in
	// that order, the unknown ones (§21.18) anywhere.
	seen := map[string]bool{}
	next := 0
	for _, why := range r.Reasons {
		if seen[why] || !reToken.MatchString(why) {
			return fault("bad_reasons")
		}
		seen[why] = true
		if !oneOf(why, rebootWhys...) {
			continue
		}
		i := next
		for i < len(rebootWhys) && rebootWhys[i] != why {
			i++
		}
		if i == len(rebootWhys) {
			return fault("bad_reasons")
		}
		next = i + 1
	}
	if r.RunningKernel != nil && !printable(*r.RunningKernel, 128) {
		return fault("bad_running_kernel")
	}
	if r.NewestKernel != nil && !printable(*r.NewestKernel, 128) {
		return fault("bad_newest_kernel")
	}
	if len(r.Services) > 16 {
		return fault("bad_services")
	}
	for _, svc := range r.Services {
		if !chars(svc, 128) {
			return fault("bad_services")
		}
	}
	if w := r.WindowNext; w != nil && (!validTime(w.Start) || !validTime(w.End)) {
		return fault("bad_time")
	}
	if sc := r.Scheduled; sc != nil {
		if !validTime(sc.At) || !optTime(sc.AnnouncedAt) {
			return fault("bad_time")
		}
		if !open(sc.Kind, "auto", "requested") {
			return fault("bad_kind")
		}
	}
	if p := r.Postponed; p != nil {
		switch {
		case !validTime(p.At), !optTime(p.Until):
			return fault("bad_time")
		case !open(p.Reason, "operation_running", "ops_file_stale", "cli_lock_held", "nodeadm_busy", "backup_failed", "window_ended", "maintenance_refused", "rate_limited", "runtime_install_failed", "hold", "reboot_missed", "container_list_failed"):
			return fault("bad_reason")
		case !chars(p.Text, 200):
			return fault("bad_text")
		}
	}
	if h := r.Hold; h != nil {
		if !validTime(h.Since) {
			return fault("bad_time")
		}
		if !chars(h.Why, 200) {
			return fault("bad_why")
		}
	}
	if l := r.Last; l != nil {
		switch {
		case !validTime(l.At):
			return fault("bad_time")
		case !open(l.By, "hostcare", "other"):
			return fault("bad_by")
		case !oneOf(l.Result, "pending", "healthy", "unhealthy"):
			return fault("bad_result")
		case !chars(l.Detail, 200):
			return fault("bad_detail")
		}
	}
	if q := r.Request; q != nil {
		switch {
		case !reHex16.MatchString(q.ID):
			return fault("bad_id")
		case !open(q.Kind, "reboot_now", "reboot_window"):
			return fault("bad_kind")
		case !open(q.State, "accepted", "done", "refused", "expired"):
			return fault("bad_state")
		case !chars(q.Text, 200):
			return fault("bad_text")
		}
	}
	return nil
}

// validateChecks: every id of checkIDs present, no id twice, a check this
// reader doesn't know (§21.18: a token) in any place (bad_check_set), then
// each entry's values.
func (s Status) validateChecks() error {
	seen := map[string]bool{}
	for _, c := range s.Checks {
		if seen[c.ID] || !reToken.MatchString(c.ID) {
			return fault("bad_check_set")
		}
		seen[c.ID] = true
	}
	for _, id := range checkIDs {
		if !seen[id] {
			return fault("bad_check_set")
		}
	}
	for _, c := range s.Checks {
		switch {
		case !open(c.Severity, "ok", "note", "warning", "critical"):
			return fault("bad_severity")
		case !chars(c.Text, 200):
			return fault("bad_text")
		case c.Value != nil && (math.IsInf(*c.Value, 0) || math.IsNaN(*c.Value)):
			return fault("bad_value")
		}
	}
	return nil
}

func (k Kernel) validate() error {
	if len(k.Groups) > 50 {
		return fault("bad_groups")
	}
	for _, g := range k.Groups {
		switch {
		case !reHex16.MatchString(g.ID):
			return fault("bad_id")
		case !open(g.Category, "io_error", "fs_readonly", "oom_kill", "machine_check", "segfault"):
			return fault("bad_category")
		case !chars(g.Subject, 64):
			return fault("bad_subject")
		case g.ContainerID != nil && !reHex64.MatchString(*g.ContainerID):
			return fault("bad_container_id")
		case !open(g.Severity, "ok", "note", "warning", "critical"):
			return fault("bad_severity")
		case g.Count > maxSafe:
			return fault("bad_count")
		case !validTime(g.FirstAt), !validTime(g.LastAt):
			return fault("bad_time")
		case !validSample(g.Sample):
			return fault("bad_sample")
		}
	}
	if k.Dropped > maxSafe {
		return fault("bad_dropped")
	}
	if !validTime(k.Since) {
		return fault("bad_time")
	}
	return nil
}

// validateFixes: at most one entry per id (bad_fixes).
func (s Status) validateFixes() error {
	seen := map[string]bool{}
	for _, f := range s.Fixes {
		switch {
		case !open(f.ID, "old_kernels", "package_cache"):
			return fault("bad_id")
		case seen[f.ID]:
			return fault("bad_fixes")
		case !validTime(f.At):
			return fault("bad_time")
		case !open(f.Result, "ok", "failed", "skipped"):
			return fault("bad_result")
		case !optChars(f.Detail, 200):
			return fault("bad_detail")
		case f.FreedBytes != nil && *f.FreedBytes > maxSafe:
			return fault("bad_freed_bytes")
		}
		seen[f.ID] = true
	}
	return nil
}

func (s Status) validateMaintenance() error {
	m := s.Maintenance
	switch {
	case m == nil:
		return nil
	case !oneOf(m.State, "none", "wanted", "granted", "refused"):
		return fault("bad_state")
	case !optTime(m.Until):
		return fault("bad_time")
	case !optChars(m.Why, 200):
		return fault("bad_why")
	}
	return nil
}

// DecodeStatus reads a status document strictly (§21.1, §21.6). Its age
// (StaleAfter) is the caller's to judge.
func DecodeStatus(b []byte) (Status, error) {
	var s Status
	ids := map[string]string{"version": "bad_version", "grace_days": "bad_grace", "checks": "bad_check_set"}
	if err := decodeDoc(b, MaxStatus, &s, ids, nil); err != nil {
		return Status{}, err
	}
	if err := s.Validate(); err != nil {
		return Status{}, err
	}
	return s, nil
}

// EncodeStatus validates s and writes it as compact JSON, nil lists as []
// (for the Hub's tests and fixtures; the Hub never writes a status file).
func EncodeStatus(s Status) ([]byte, error) {
	if err := s.Validate(); err != nil {
		return nil, err
	}
	if s.Updates.Held == nil {
		s.Updates.Held = []Held{}
	}
	if s.Reboot.Reasons == nil {
		s.Reboot.Reasons = []string{}
	}
	if s.Reboot.Services == nil {
		s.Reboot.Services = []string{}
	}
	if s.Kernel.Groups == nil {
		s.Kernel.Groups = []KernelGroup{}
	}
	if s.Fixes == nil {
		s.Fixes = []Fix{}
	}
	return encodeDoc(s, MaxStatus)
}
