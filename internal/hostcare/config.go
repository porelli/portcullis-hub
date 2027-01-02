package hostcare

import (
	"math"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

// MaxConfig and MaxMaintenance are §21.2's and §21.7's caps.
const (
	MaxConfig      = 8 << 10
	MaxMaintenance = 1 << 10
)

// Config is §21.2's config.json (installer → hostcare). Its reader is a
// port of hostcare's own (core hostcare/src/docs.rs Config::validate), so
// a config nodeagent accepts is one hostcare runs with.
type Config struct {
	V           int       `json:"v"`
	Carrier     string    `json:"carrier"`
	Server      string    `json:"server"`
	HoldsCore   bool      `json:"holds_core"`
	InDir       string    `json:"in_dir"`
	OutDir      string    `json:"out_dir"`
	TextfileDir *string   `json:"textfile_dir"`
	WriterUID   uint64    `json:"writer_uid"`
	Operator    *Operator `json:"operator"`
	Checkout    *string   `json:"checkout"`
	LockFile    *string   `json:"lock_file"`
	Runtime     string    `json:"runtime"`
}

// Operator is §21.2's operator.
type Operator struct {
	User       string  `json:"user"`
	UID        uint64  `json:"uid"`
	GID        uint64  `json:"gid"`
	Home       string  `json:"home"`
	RuntimeDir *string `json:"runtime_dir"`
}

// closedObject: §21.18 rule 3, the operator object refuses unknown keys
// (it decides who hostcare runs ./portcullis as).
func (Operator) closedObject() {}

var (
	reUnixUser = regexp.MustCompile(`^[a-z_][a-z0-9_-]{0,31}$`)
	reWorkerID = regexp.MustCompile(`^[a-z][a-z0-9-]{0,30}$`)
)

// validConfigServer is hostcare's valid_server.
func validConfigServer(carrier, server string) bool {
	switch carrier {
	case "primary":
		return server == "primary"
	case "worker":
		return reWorkerID.MatchString(server) && !strings.HasSuffix(server, "-") && server != "primary"
	case "kubernetes":
		return reNode.MatchString(server)
	}
	return false
}

// cleanAbsPath is hostcare's clean_abs_path: absolute, ≤ 256 bytes, no
// control character, no empty, "." or ".." component.
func cleanAbsPath(s string) bool {
	if len(s) > 256 || !strings.HasPrefix(s, "/") {
		return false
	}
	for _, r := range s {
		if r < 0x20 || r == 0x7f || (r >= 0x80 && r < 0xa0) {
			return false
		}
	}
	if s == "/" {
		return true
	}
	for _, c := range strings.Split(s[1:], "/") {
		if c == "" || c == "." || c == ".." {
			return false
		}
	}
	return true
}

// runsCLI: the server runs ./portcullis (an operator and a checkout).
func (c Config) runsCLI() bool { return c.HoldsCore || c.Carrier == "worker" }

// Validate applies §21.2's rules in hostcare's order: first what its typed
// decode checks (carrier, the u32 ids, runtime, in field order), then its
// validate.
func (c Config) Validate() error {
	if c.V != 1 {
		return fault("bad_version")
	}
	if !oneOf(c.Carrier, "primary", "worker", "kubernetes") {
		return fault("bad_carrier")
	}
	if c.WriterUID > math.MaxUint32 {
		return fault("bad_writer_uid")
	}
	if op := c.Operator; op != nil {
		if op.UID > math.MaxUint32 {
			return fault("bad_uid")
		}
		if op.GID > math.MaxUint32 {
			return fault("bad_gid")
		}
	}
	if !oneOf(c.Runtime, "docker", "podman", "kubernetes") {
		return fault("bad_runtime")
	}
	if !validConfigServer(c.Carrier, c.Server) {
		return fault("bad_server")
	}
	if (c.Carrier == "primary" && !c.HoldsCore) || (c.Carrier == "worker" && c.HoldsCore) {
		return fault("bad_holds_core")
	}
	if !cleanAbsPath(c.InDir) {
		return fault("bad_in_dir")
	}
	if !cleanAbsPath(c.OutDir) {
		return fault("bad_out_dir")
	}
	if (c.Carrier == "primary") != (c.TextfileDir != nil) || (c.TextfileDir != nil && !cleanAbsPath(*c.TextfileDir)) {
		return fault("bad_textfile_dir")
	}
	if (c.Carrier == "kubernetes") != (c.WriterUID == 0) {
		return fault("bad_writer_uid")
	}
	if (c.Operator != nil) != c.runsCLI() {
		return fault("bad_operator")
	}
	if op := c.Operator; op != nil {
		if err := op.validate(c.Runtime); err != nil {
			return err
		}
	}
	if (c.Checkout != nil) != c.runsCLI() || (c.Checkout != nil && !cleanAbsPath(*c.Checkout)) {
		return fault("bad_checkout")
	}
	switch {
	case c.Checkout == nil && c.LockFile == nil:
	case c.Checkout != nil && c.LockFile != nil:
		want := *c.Checkout + "/.portcullis.lock"
		if *c.Checkout == "/" {
			want = "/.portcullis.lock"
		}
		if *c.LockFile != want {
			return fault("bad_lock_file")
		}
	default:
		return fault("bad_lock_file")
	}
	if (c.Carrier == "kubernetes") != (c.Runtime == "kubernetes") {
		return fault("bad_runtime")
	}
	return nil
}

func (o Operator) validate(runtime string) error {
	switch {
	case !reUnixUser.MatchString(o.User):
		return fault("bad_user")
	case o.UID < 1:
		return fault("bad_uid")
	case o.GID < 1:
		return fault("bad_gid")
	case !cleanAbsPath(o.Home):
		return fault("bad_home")
	case o.RuntimeDir != nil && (runtime != "podman" || !cleanAbsPath(*o.RuntimeDir)):
		return fault("bad_runtime_dir")
	}
	return nil
}

// DecodeConfig reads a config.json strictly (§21.1, §21.2).
func DecodeConfig(b []byte) (Config, error) {
	var c Config
	if err := decodeDoc(b, MaxConfig, &c, nil, nil); err != nil {
		return Config{}, err
	}
	if err := c.Validate(); err != nil {
		return Config{}, err
	}
	return c, nil
}

// EncodeConfig validates c and writes it as compact JSON.
func EncodeConfig(c Config) ([]byte, error) {
	if err := c.Validate(); err != nil {
		return nil, err
	}
	return encodeDoc(c, MaxConfig)
}

// MaintenanceFile is §21.7's maintenance.json (kubernetes only, nodeagent →
// hostcare). It has no kind key: a refusal's kind is never written.
type MaintenanceFile struct {
	V     int        `json:"v"`
	State string     `json:"state"`
	Until *time.Time `json:"until"`
	Why   *string    `json:"why"`
	At    time.Time  `json:"at"`
	Solo  bool       `json:"solo"`
}

// MaxWhy is §21.7's why bound, in characters.
const MaxWhy = 200

// Validate applies §21.7's value rules (not the clock check), in
// hostcare's order.
func (m MaintenanceFile) Validate() error {
	switch {
	case m.V != 1:
		return fault("bad_version")
	case !oneOf(m.State, "granted", "refused"):
		return fault("bad_state")
	case !optTime(m.Until) || !validTime(m.At):
		return fault("bad_time")
	case (m.Until != nil) != (m.State == "granted"):
		return fault("bad_until")
	case (m.Why == nil) != (m.State == "granted") || (m.Why != nil && utf8.RuneCountInString(*m.Why) > MaxWhy):
		return fault("bad_why")
	}
	return nil
}

// DecodeMaintenanceFile reads a maintenance file strictly with the clock
// check at now: older than 10 min is stale, more than 5 min ahead future.
func DecodeMaintenanceFile(b []byte, now time.Time) (MaintenanceFile, error) {
	var m MaintenanceFile
	if err := decodeDoc(b, MaxMaintenance, &m, nil, nil); err != nil {
		return MaintenanceFile{}, err
	}
	if err := m.Validate(); err != nil {
		return MaintenanceFile{}, err
	}
	switch {
	case m.At.After(now.Add(futureSkew)):
		return MaintenanceFile{}, fault("future")
	case m.At.Before(now.Add(-opsStale)):
		return MaintenanceFile{}, fault("stale")
	}
	return m, nil
}

// EncodeMaintenanceFile validates m and writes it as compact JSON.
func EncodeMaintenanceFile(m MaintenanceFile) ([]byte, error) {
	if err := m.Validate(); err != nil {
		return nil, err
	}
	return encodeDoc(m, MaxMaintenance)
}
