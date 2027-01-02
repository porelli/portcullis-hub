package hostcare

import (
	"bytes"
	"encoding/json"
	"math"
	"reflect"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

// Size caps (contract §21.3–21.6). Trailing whitespace counts toward them.
const (
	MaxSettings   = 4 << 10
	MaxRequest    = 1 << 10
	MaxRunningOps = 64 << 10
	MaxStatus     = 64 << 10

	// StaleAfter is the age of a status's written_at after which the Hub
	// shows host care as stale (plan 03 "Fail closed when reading").
	StaleAfter = 2 * time.Hour

	// maxSafe is §21.1's integer bound, 2^53 − 1.
	maxSafe = 1<<53 - 1
	// MaxSeq is the highest settings seq (§21.1's bound; above it is bad_seq).
	MaxSeq = maxSafe
	// maxOps is §21.5's ops bound.
	maxOps = 256
	// Clock checks (§21.1): a request's at or a running-ops written_at may be
	// up to 5 min ahead; a running-ops written_at up to 10 min old. Both
	// bounds are inclusive.
	futureSkew = 5 * time.Minute
	opsStale   = 10 * time.Minute
	// maxDepth bounds the parser's nesting; §21 documents nest 4 deep.
	maxDepth = 32
)

// DocError is a §21 reader refusal. ID is the reader id of the contract and
// of the shared vectors (unknown_key, bad_time, future, …). It carries no
// document bytes.
type DocError struct {
	ID string
}

func (e *DocError) Error() string { return "hostcare: invalid document: " + e.ID }

func fault(id string) error { return &DocError{ID: id} }

// Settings is §21.3's settings document (writer → hostcare).
type Settings struct {
	V         int       `json:"v"`
	Seq       uint64    `json:"seq"`
	Mode      string    `json:"mode"`
	Window    Window    `json:"window"`
	GraceDays int       `json:"grace_days"`
	Updates   string    `json:"updates"`
	WrittenAt time.Time `json:"written_at"`
	Actor     string    `json:"actor"`
}

// Window is a settings window (§21.3, §21.11).
type Window struct {
	Days    []string `json:"days"`
	Start   string   `json:"start"`
	Minutes int      `json:"minutes"`
}

// Request is §21.4's reboot request (writer → hostcare).
type Request struct {
	V     int       `json:"v"`
	ID    string    `json:"id"`
	Kind  string    `json:"kind"`
	At    time.Time `json:"at"`
	Actor string    `json:"actor"`
}

// RunningOps is §21.5's running-operations document (writer → hostcare).
type RunningOps struct {
	V         int       `json:"v"`
	WrittenAt time.Time `json:"written_at"`
	Ops       []Op      `json:"ops"`
}

// Op is one running operation in RunningOps.
type Op struct {
	OpID      string    `json:"op_id"`
	Op        string    `json:"op"`
	Key       string    `json:"key"`
	StartedAt time.Time `json:"started_at"`
}

var (
	reHex16     = regexp.MustCompile(`^[0-9a-f]{16}$`)
	reHex32     = regexp.MustCompile(`^[0-9a-f]{32}$`)
	reHex64     = regexp.MustCompile(`^[0-9a-f]{64}$`)
	reOp        = regexp.MustCompile(`^[a-z][a-z0-9_]{0,31}$`)
	reStart     = regexp.MustCompile(`^([01][0-9]|2[0-3]):[0-5][0-9]$`)
	reActorUser = regexp.MustCompile(`^[a-z0-9._-]+$`)
	reActorCLI  = regexp.MustCompile(`^cli:[a-z_][a-z0-9_-]{0,31}$`)
)

var weekdays = map[string]bool{"mon": true, "tue": true, "wed": true, "thu": true, "fri": true, "sat": true, "sun": true}

// validTime is §21.1's time rule for a typed value: UTC, whole seconds and
// a four-digit year, so it encodes as exactly YYYY-MM-DDTHH:MM:SSZ.
func validTime(t time.Time) bool {
	return t.Location() == time.UTC && t.Nanosecond() == 0 && t.Year() >= 0 && t.Year() <= 9999
}

func validActor(a string) bool {
	return len(a) <= 64 && (reActorUser.MatchString(a) || reActorCLI.MatchString(a))
}

// ValidActor is §21.3's actor rule: an LLDAP username or cli:<user>.
func ValidActor(a string) bool { return validActor(a) }

// ValidCLIActor is §21.3's cli:<operator user> form only.
func ValidCLIActor(a string) bool { return reActorCLI.MatchString(a) }

// ValidZone is a status's tz rule (§21.6), for nodeadm's pinned zone.
func ValidZone(z string) bool { return reTZ.MatchString(z) }

// validateContent checks the settings content (§21.3), shared by a settings
// document and a status's settings.effective. days: the length and values
// (bad_days) before uniqueness (duplicate_day).
func validateContent(mode string, w Window, grace int, updates string) error {
	if mode != "A" && mode != "B" && mode != "C" {
		return fault("bad_mode")
	}
	if len(w.Days) < 1 || len(w.Days) > 7 {
		return fault("bad_days")
	}
	for _, d := range w.Days {
		if !weekdays[d] {
			return fault("bad_days")
		}
	}
	seen := map[string]bool{}
	for _, d := range w.Days {
		if seen[d] {
			return fault("duplicate_day")
		}
		seen[d] = true
	}
	if !reStart.MatchString(w.Start) {
		return fault("bad_start")
	}
	if w.Minutes < 60 || w.Minutes > 360 {
		return fault("bad_minutes")
	}
	if grace < 1 || grace > 90 {
		return fault("bad_grace")
	}
	if updates != "security" && updates != "all" {
		return fault("bad_updates")
	}
	return nil
}

// Validate applies §21.3's value rules.
func (s Settings) Validate() error {
	if s.V != 1 {
		return fault("bad_version")
	}
	if s.Seq < 1 || s.Seq > maxSafe {
		return fault("bad_seq")
	}
	if err := validateContent(s.Mode, s.Window, s.GraceDays, s.Updates); err != nil {
		return err
	}
	if !validTime(s.WrittenAt) {
		return fault("bad_time")
	}
	if !validActor(s.Actor) {
		return fault("bad_actor")
	}
	return nil
}

// Validate applies §21.4's value rules (not the clock check).
func (r Request) Validate() error {
	if r.V != 1 {
		return fault("bad_version")
	}
	if !reHex16.MatchString(r.ID) {
		return fault("bad_id")
	}
	if r.Kind != "reboot_now" && r.Kind != "reboot_window" {
		return fault("bad_kind")
	}
	if !validTime(r.At) {
		return fault("bad_time")
	}
	if !validActor(r.Actor) {
		return fault("bad_actor")
	}
	return nil
}

// Validate applies §21.5's value rules (not the clock checks): the ops count
// before its entries.
func (o RunningOps) Validate() error {
	if o.V != 1 {
		return fault("bad_version")
	}
	if !validTime(o.WrittenAt) {
		return fault("bad_time")
	}
	if len(o.Ops) > maxOps {
		return fault("too_many_ops")
	}
	for _, op := range o.Ops {
		if !reHex16.MatchString(op.OpID) {
			return fault("bad_op_id")
		}
		if !reOp.MatchString(op.Op) {
			return fault("bad_op")
		}
		if !validOpsKey(op.Key) {
			return fault("bad_key")
		}
		if !validTime(op.StartedAt) {
			return fault("bad_time")
		}
	}
	return nil
}

// validOpsKey is the readers' key rule (§21.5): 1–128 bytes of printable
// ASCII without spaces. The Hub's validOpKey grammar is its writer rule.
func validOpsKey(k string) bool {
	if len(k) < 1 || len(k) > 128 {
		return false
	}
	for i := 0; i < len(k); i++ {
		if k[i] < 0x21 || k[i] > 0x7e {
			return false
		}
	}
	return true
}

// Freshness judges written_at at now (§21.1 clock checks, both bounds
// inclusive): "future" more than 5 min ahead, "stale" more than 10 min old,
// else "fresh".
func (o RunningOps) Freshness(now time.Time) string {
	switch {
	case o.WrittenAt.After(now.Add(futureSkew)):
		return "future"
	case o.WrittenAt.Before(now.Add(-opsStale)):
		return "stale"
	}
	return "fresh"
}

// DecodeSettings reads a settings document strictly (§21.1, §21.3). It does
// not apply the host's sequence rule (seq_not_newer).
func DecodeSettings(b []byte) (Settings, error) {
	var s Settings
	if err := decodeDoc(b, MaxSettings, &s, map[string]string{"grace_days": "bad_grace"}, nil); err != nil {
		return Settings{}, err
	}
	if err := s.Validate(); err != nil {
		return Settings{}, err
	}
	return s, nil
}

// DecodeRequest reads a reboot request strictly (§21.4), with the clock
// check at now (future).
func DecodeRequest(b []byte, now time.Time) (Request, error) {
	var r Request
	if err := decodeDoc(b, MaxRequest, &r, nil, nil); err != nil {
		return Request{}, err
	}
	if err := r.Validate(); err != nil {
		return Request{}, err
	}
	if r.At.After(now.Add(futureSkew)) {
		return Request{}, fault("future")
	}
	return r, nil
}

// DecodeRunningOps reads a running-ops document strictly (§21.5), with the
// clock checks at now (future, stale).
func DecodeRunningOps(b []byte, now time.Time) (RunningOps, error) {
	var o RunningOps
	countFirst := func(root *jnode) error {
		if ops := root.get("ops"); ops.kind == jArr && len(ops.vals) > maxOps {
			return fault("too_many_ops")
		}
		return nil
	}
	if err := decodeDoc(b, MaxRunningOps, &o, nil, countFirst); err != nil {
		return RunningOps{}, err
	}
	if err := o.Validate(); err != nil {
		return RunningOps{}, err
	}
	if f := o.Freshness(now); f != "fresh" {
		return RunningOps{}, fault(f)
	}
	return o, nil
}

// EncodeSettings validates s and writes it as compact JSON.
func EncodeSettings(s Settings) ([]byte, error) {
	if err := s.Validate(); err != nil {
		return nil, err
	}
	return encodeDoc(s, MaxSettings)
}

// EncodeRequest validates r and writes it as compact JSON.
func EncodeRequest(r Request) ([]byte, error) {
	if err := r.Validate(); err != nil {
		return nil, err
	}
	return encodeDoc(r, MaxRequest)
}

// EncodeRunningOps validates o and writes it as compact JSON; nil ops are
// written as [].
func EncodeRunningOps(o RunningOps) ([]byte, error) {
	if err := o.Validate(); err != nil {
		return nil, err
	}
	if o.Ops == nil {
		o.Ops = []Op{}
	}
	return encodeDoc(o, MaxRunningOps)
}

// encodeDoc marshals a validated document: every key present (nulls as
// null), compact, no HTML escaping. Strings must be valid UTF-8 (the
// encoder would replace bad bytes silently), and the result fits max.
func encodeDoc(v any, max int) ([]byte, error) {
	if !validStrings(reflect.ValueOf(v)) {
		return nil, fault("bad_utf8")
	}
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		return nil, err
	}
	out := bytes.TrimSuffix(buf.Bytes(), []byte("\n"))
	if len(out) > max {
		return nil, fault("too_large")
	}
	return out, nil
}

func validStrings(v reflect.Value) bool {
	switch v.Kind() {
	case reflect.String:
		return utf8.ValidString(v.String())
	case reflect.Pointer:
		return v.IsNil() || validStrings(v.Elem())
	case reflect.Slice:
		for i := 0; i < v.Len(); i++ {
			if !validStrings(v.Index(i)) {
				return false
			}
		}
	case reflect.Struct:
		if v.Type() == timeType {
			return true
		}
		for i := 0; i < v.NumField(); i++ {
			if !validStrings(v.Field(i)) {
				return false
			}
		}
	}
	return true
}

// ---- strict decoding -------------------------------------------------------

// decodeDoc runs the vectors README's steps 1–4 and the typed part of step
// 5 (types, integer and time grammar) into out, a pointer to a document
// struct. The caller then runs Validate, the cross-field and clock checks.
// ids maps a JSON key to its fault id where it isn't bad_<key>. pre, when
// set, runs after the v check and before the typed decode.
func decodeDoc(b []byte, max int, out any, ids map[string]string, pre func(*jnode) error) error {
	root, err := parseDoc(b, max)
	if err != nil {
		return err
	}
	if root.kind != jObj {
		return fault("bad_json")
	}
	t := reflect.TypeOf(out).Elem()
	// §21.18: an unknown key is a fault only in a closed object (passUnknown
	// skips the others); a duplicate is refused at any depth, inside
	// ignored values too.
	if id := checkKeys(root, t, passUnknown); id != "" {
		return fault(id)
	}
	if hasDuplicate(root) {
		return fault("duplicate_key")
	}
	for _, pass := range []keyPass{passMissing, passNull} {
		if id := checkKeys(root, t, pass); id != "" {
			return fault(id)
		}
	}
	if v := root.get("v"); v.kind != jNum || v.s != "1" {
		return fault("bad_version")
	}
	if err := checkCrit(root, t); err != nil {
		return err
	}
	if pre != nil {
		if err := pre(root); err != nil {
			return err
		}
	}
	return decodeValue(root, reflect.ValueOf(out).Elem(), "bad_json", ids)
}

type jkind uint8

const (
	jNull jkind = iota
	jBool
	jNum
	jStr
	jArr
	jObj
)

// jnode is a parsed JSON value. Objects keep their keys in document order,
// duplicates included; a number keeps its literal.
type jnode struct {
	kind jkind
	b    bool
	s    string
	keys []string
	vals []*jnode
}

// get returns the first value of key in an object, or nil.
func (n *jnode) get(key string) *jnode {
	for i, k := range n.keys {
		if k == key {
			return n.vals[i]
		}
	}
	return nil
}

// parseDoc is steps 1 and 2: the cap on the bytes, then the parse (valid
// UTF-8, no lone-surrogate \u escape, JSON whitespace only after the
// value). A syntax fault the contract has no id for is bad_json.
func parseDoc(b []byte, max int) (*jnode, error) {
	if len(b) > max {
		return nil, fault("too_large")
	}
	if !utf8.Valid(b) {
		return nil, fault("bad_utf8")
	}
	p := &parser{b: b}
	p.ws()
	n, err := p.value(0)
	if err != nil {
		return nil, err
	}
	p.ws()
	if p.i < len(p.b) {
		return nil, fault("trailing_data")
	}
	return n, nil
}

type parser struct {
	b []byte
	i int
}

var errSyntax = &DocError{ID: "bad_json"}

func (p *parser) ws() {
	for p.i < len(p.b) {
		switch p.b[p.i] {
		case ' ', '\t', '\n', '\r':
			p.i++
		default:
			return
		}
	}
}

func (p *parser) lit(s string) bool {
	if bytes.HasPrefix(p.b[p.i:], []byte(s)) {
		p.i += len(s)
		return true
	}
	return false
}

func (p *parser) value(depth int) (*jnode, error) {
	if depth > maxDepth || p.i >= len(p.b) {
		return nil, errSyntax
	}
	switch c := p.b[p.i]; {
	case c == '{':
		return p.object(depth)
	case c == '[':
		return p.array(depth)
	case c == '"':
		s, err := p.str()
		if err != nil {
			return nil, err
		}
		return &jnode{kind: jStr, s: s}, nil
	case c == '-' || (c >= '0' && c <= '9'):
		return p.number()
	case p.lit("true"):
		return &jnode{kind: jBool, b: true}, nil
	case p.lit("false"):
		return &jnode{kind: jBool}, nil
	case p.lit("null"):
		return &jnode{kind: jNull}, nil
	}
	return nil, errSyntax
}

func (p *parser) object(depth int) (*jnode, error) {
	n := &jnode{kind: jObj, keys: []string{}, vals: []*jnode{}}
	p.i++
	p.ws()
	if p.i < len(p.b) && p.b[p.i] == '}' {
		p.i++
		return n, nil
	}
	for {
		p.ws()
		if p.i >= len(p.b) || p.b[p.i] != '"' {
			return nil, errSyntax
		}
		k, err := p.str()
		if err != nil {
			return nil, err
		}
		p.ws()
		if p.i >= len(p.b) || p.b[p.i] != ':' {
			return nil, errSyntax
		}
		p.i++
		p.ws()
		v, err := p.value(depth + 1)
		if err != nil {
			return nil, err
		}
		n.keys = append(n.keys, k)
		n.vals = append(n.vals, v)
		p.ws()
		if p.i >= len(p.b) {
			return nil, errSyntax
		}
		switch p.b[p.i] {
		case ',':
			p.i++
		case '}':
			p.i++
			return n, nil
		default:
			return nil, errSyntax
		}
	}
}

func (p *parser) array(depth int) (*jnode, error) {
	n := &jnode{kind: jArr, vals: []*jnode{}}
	p.i++
	p.ws()
	if p.i < len(p.b) && p.b[p.i] == ']' {
		p.i++
		return n, nil
	}
	for {
		p.ws()
		v, err := p.value(depth + 1)
		if err != nil {
			return nil, err
		}
		n.vals = append(n.vals, v)
		p.ws()
		if p.i >= len(p.b) {
			return nil, errSyntax
		}
		switch p.b[p.i] {
		case ',':
			p.i++
		case ']':
			p.i++
			return n, nil
		default:
			return nil, errSyntax
		}
	}
}

// str parses a string at p.i (an opening quote). The bytes are already
// valid UTF-8; a \u escape that is a lone surrogate is bad_utf8, where Go's
// decoder would silently put U+FFFD.
func (p *parser) str() (string, error) {
	p.i++
	var sb strings.Builder
	for {
		if p.i >= len(p.b) {
			return "", errSyntax
		}
		c := p.b[p.i]
		switch {
		case c == '"':
			p.i++
			return sb.String(), nil
		case c < 0x20:
			return "", errSyntax
		case c != '\\':
			sb.WriteByte(c)
			p.i++
			continue
		}
		p.i++
		if p.i >= len(p.b) {
			return "", errSyntax
		}
		e := p.b[p.i]
		p.i++
		switch e {
		case '"', '\\', '/':
			sb.WriteByte(e)
		case 'b':
			sb.WriteByte('\b')
		case 'f':
			sb.WriteByte('\f')
		case 'n':
			sb.WriteByte('\n')
		case 'r':
			sb.WriteByte('\r')
		case 't':
			sb.WriteByte('\t')
		case 'u':
			r, ok := p.hex4()
			if !ok {
				return "", errSyntax
			}
			switch {
			case r >= 0xdc00 && r <= 0xdfff:
				return "", fault("bad_utf8")
			case r >= 0xd800 && r <= 0xdbff:
				if !p.lit(`\u`) {
					return "", fault("bad_utf8")
				}
				lo, ok := p.hex4()
				if !ok {
					return "", errSyntax
				}
				if lo < 0xdc00 || lo > 0xdfff {
					return "", fault("bad_utf8")
				}
				r = 0x10000 + (r-0xd800)<<10 + (lo - 0xdc00)
			}
			sb.WriteRune(r)
		default:
			return "", errSyntax
		}
	}
}

func (p *parser) hex4() (rune, bool) {
	if p.i+4 > len(p.b) {
		return 0, false
	}
	v, err := strconv.ParseUint(string(p.b[p.i:p.i+4]), 16, 32)
	if err != nil {
		return 0, false
	}
	p.i += 4
	return rune(v), true
}

// number scans a JSON number (RFC 8259 grammar) and keeps its literal.
func (p *parser) number() (*jnode, error) {
	start := p.i
	digits := func() int {
		s := p.i
		for p.i < len(p.b) && p.b[p.i] >= '0' && p.b[p.i] <= '9' {
			p.i++
		}
		return p.i - s
	}
	if p.b[p.i] == '-' {
		p.i++
	}
	if p.i < len(p.b) && p.b[p.i] == '0' {
		p.i++
	} else if digits() == 0 {
		return nil, errSyntax
	}
	if p.i < len(p.b) && p.b[p.i] == '.' {
		p.i++
		if digits() == 0 {
			return nil, errSyntax
		}
	}
	if p.i < len(p.b) && (p.b[p.i] == 'e' || p.b[p.i] == 'E') {
		p.i++
		if p.i < len(p.b) && (p.b[p.i] == '+' || p.b[p.i] == '-') {
			p.i++
		}
		if digits() == 0 {
			return nil, errSyntax
		}
	}
	// A leading zero followed by more digits ("01") is not JSON.
	if p.i < len(p.b) && p.b[p.i] >= '0' && p.b[p.i] <= '9' {
		return nil, errSyntax
	}
	return &jnode{kind: jNum, s: string(p.b[start:p.i])}, nil
}

// ---- key checks (step 3), driven by the document types -----------------------

type keyPass int

const (
	passUnknown keyPass = iota // only in closed objects (§21.18 rule 3)
	passMissing
	passNull
)

// closedObject marks a document type whose unknown keys are refused
// (§21.18 rule 3: config's operator); every other object ignores them.
type closedObject interface{ closedObject() }

var closedType = reflect.TypeOf((*closedObject)(nil)).Elem()

// hasDuplicate: a key twice in one object anywhere in the tree.
func hasDuplicate(n *jnode) bool {
	if n.kind == jObj {
		seen := map[string]bool{}
		for _, k := range n.keys {
			if seen[k] {
				return true
			}
			seen[k] = true
		}
	}
	for _, v := range n.vals {
		if hasDuplicate(v) {
			return true
		}
	}
	return false
}

// maxCrit: §21.18's cap on a document's crit list.
const maxCrit = 32

var reCritPart = regexp.MustCompile(`^[a-z][a-z0-9_]{0,63}$`)

// checkCrit is §21.18's crit check (step 4a, after v): absent is fine;
// else a list of 1–32 distinct names of 1–8 keys joined by "." (bad_crit,
// null included), each naming a key of t through objects, lists and
// optional values (unknown_critical).
func checkCrit(root *jnode, t reflect.Type) error {
	crit := root.get("crit")
	if crit == nil {
		return nil
	}
	if crit.kind != jArr || len(crit.vals) == 0 || len(crit.vals) > maxCrit {
		return fault("bad_crit")
	}
	seen := map[string]bool{}
	for _, v := range crit.vals {
		if v.kind != jStr || seen[v.s] || !critName(v.s) {
			return fault("bad_crit")
		}
		seen[v.s] = true
	}
	for _, v := range crit.vals {
		if !knows(t, strings.Split(v.s, ".")) {
			return fault("unknown_critical")
		}
	}
	return nil
}

func critName(s string) bool {
	parts := strings.Split(s, ".")
	if len(parts) > 8 {
		return false
	}
	for _, p := range parts {
		if !reCritPart.MatchString(p) {
			return false
		}
	}
	return true
}

// knows: whether path names a key of t.
func knows(t reflect.Type, path []string) bool {
	for t.Kind() == reflect.Pointer || t.Kind() == reflect.Slice {
		t = t.Elem()
	}
	if len(path) == 0 {
		return true
	}
	if t.Kind() != reflect.Struct || t == timeType {
		return false
	}
	for _, f := range fieldsOf(t) {
		if f.name == path[0] {
			return knows(f.t, path[1:])
		}
	}
	return false
}

var timeType = reflect.TypeOf(time.Time{})

type jsonField struct {
	name string
	idx  int
	t    reflect.Type
}

var fieldCache sync.Map // reflect.Type → []jsonField

// fieldsOf lists a document struct's JSON keys. A pointer field is the only
// kind that may be null.
func fieldsOf(t reflect.Type) []jsonField {
	if f, ok := fieldCache.Load(t); ok {
		return f.([]jsonField)
	}
	var fs []jsonField
	for i := 0; i < t.NumField(); i++ {
		f := t.Field(i)
		name, _, _ := strings.Cut(f.Tag.Get("json"), ",")
		fs = append(fs, jsonField{name: name, idx: i, t: f.Type})
	}
	fieldCache.Store(t, fs)
	return fs
}

// checkKeys runs one key pass over the whole tree, returning its id at the
// first fault. A value of the wrong type is left to the value checks.
func checkKeys(n *jnode, t reflect.Type, pass keyPass) string {
	for t.Kind() == reflect.Pointer {
		t = t.Elem()
	}
	switch {
	case t == timeType:
		return ""
	case t.Kind() == reflect.Slice:
		if n.kind == jArr {
			for _, e := range n.vals {
				if id := checkKeys(e, t.Elem(), pass); id != "" {
					return id
				}
			}
		}
		return ""
	case t.Kind() != reflect.Struct || n.kind != jObj:
		return ""
	}
	fs := fieldsOf(t)
	switch pass {
	case passUnknown:
		if !t.Implements(closedType) {
			break
		}
		for _, k := range n.keys {
			known := false
			for _, f := range fs {
				known = known || f.name == k
			}
			if !known {
				return "unknown_key"
			}
		}
	case passMissing:
		for _, f := range fs {
			if n.get(f.name) == nil {
				return "missing_key"
			}
		}
	case passNull:
		for _, f := range fs {
			if v := n.get(f.name); v != nil && v.kind == jNull && f.t.Kind() != reflect.Pointer {
				return "null_key"
			}
		}
	}
	for _, f := range fs {
		if v := n.get(f.name); v != nil && v.kind != jNull {
			if id := checkKeys(v, f.t, pass); id != "" {
				return id
			}
		}
	}
	return ""
}

// ---- typed decode (the typed part of step 5) --------------------------------

// decodeValue fills v from n. id is the fault for this value (bad_<key>, the
// array's key for its elements); a time is always bad_time.
func decodeValue(n *jnode, v reflect.Value, id string, ids map[string]string) error {
	t := v.Type()
	switch {
	case t.Kind() == reflect.Pointer:
		if n.kind == jNull {
			v.SetZero()
			return nil
		}
		p := reflect.New(t.Elem())
		if err := decodeValue(n, p.Elem(), id, ids); err != nil {
			return err
		}
		v.Set(p)
	case t == timeType:
		tm, ok := parseTime(n)
		if !ok {
			return fault("bad_time")
		}
		v.Set(reflect.ValueOf(tm))
	case t.Kind() == reflect.Struct:
		if n.kind != jObj {
			return fault(id)
		}
		for _, f := range fieldsOf(t) {
			fid := ids[f.name]
			if fid == "" {
				fid = "bad_" + f.name
			}
			if err := decodeValue(n.get(f.name), v.Field(f.idx), fid, ids); err != nil {
				return err
			}
		}
	case t.Kind() == reflect.Slice:
		if n.kind != jArr {
			return fault(id)
		}
		s := reflect.MakeSlice(t, len(n.vals), len(n.vals))
		for i, e := range n.vals {
			if err := decodeValue(e, s.Index(i), id, ids); err != nil {
				return err
			}
		}
		v.Set(s)
	case t.Kind() == reflect.String:
		if n.kind != jStr {
			return fault(id)
		}
		v.SetString(n.s)
	case t.Kind() == reflect.Bool:
		if n.kind != jBool {
			return fault(id)
		}
		v.SetBool(n.b)
	case t.Kind() == reflect.Int:
		u, ok := parseInt(n)
		if !ok {
			return fault(id)
		}
		v.SetInt(int64(u))
	case t.Kind() == reflect.Uint64:
		u, ok := parseInt(n)
		if !ok {
			return fault(id)
		}
		v.SetUint(u)
	case t.Kind() == reflect.Float64:
		if n.kind != jNum {
			return fault(id)
		}
		f, err := strconv.ParseFloat(n.s, 64)
		if err != nil || math.IsInf(f, 0) || math.IsNaN(f) {
			return fault(id)
		}
		v.SetFloat(f)
	default:
		panic("hostcare: unsupported field type " + t.String())
	}
	return nil
}

// parseInt is §21.1's integer rule: digits only (no sign, fraction or
// exponent), 0 … 2^53 − 1.
func parseInt(n *jnode) (uint64, bool) {
	if n.kind != jNum || strings.ContainsAny(n.s, "-.eE") {
		return 0, false
	}
	u, err := strconv.ParseUint(n.s, 10, 64)
	if err != nil || u > maxSafe {
		return 0, false
	}
	return u, true
}

// parseTime is §21.1's time grammar: exactly YYYY-MM-DDTHH:MM:SSZ, seconds
// 00–59, a valid calendar date.
func parseTime(n *jnode) (time.Time, bool) {
	s := n.s
	if n.kind != jStr || len(s) != 20 || s[10] != 'T' || s[13] != ':' || s[16] != ':' || s[19] != 'Z' {
		return time.Time{}, false
	}
	y, mo, d, ok := civilDate(s[:10])
	if !ok {
		return time.Time{}, false
	}
	h, ok1 := num2(s[11:13])
	mi, ok2 := num2(s[14:16])
	se, ok3 := num2(s[17:19])
	if !ok1 || !ok2 || !ok3 || h > 23 || mi > 59 || se > 59 {
		return time.Time{}, false
	}
	return time.Date(y, time.Month(mo), d, h, mi, se, 0, time.UTC), true
}

// civilDate parses exactly YYYY-MM-DD with a valid calendar date.
func civilDate(s string) (y, mo, d int, ok bool) {
	if len(s) != 10 || s[4] != '-' || s[7] != '-' {
		return 0, 0, 0, false
	}
	yh, ok1 := num2(s[0:2])
	yl, ok2 := num2(s[2:4])
	mo, ok3 := num2(s[5:7])
	d, ok4 := num2(s[8:10])
	if !ok1 || !ok2 || !ok3 || !ok4 || mo < 1 || mo > 12 || d < 1 {
		return 0, 0, 0, false
	}
	y = yh*100 + yl
	// Day 0 of the next month is the last day of this one.
	if d > time.Date(y, time.Month(mo)+1, 0, 0, 0, 0, 0, time.UTC).Day() {
		return 0, 0, 0, false
	}
	return y, mo, d, true
}

func num2(s string) (int, bool) {
	if len(s) != 2 || s[0] < '0' || s[0] > '9' || s[1] < '0' || s[1] > '9' {
		return 0, false
	}
	return int(s[0]-'0')*10 + int(s[1]-'0'), true
}
