package templates

import (
	"errors"
	"fmt"
	"path"
	"regexp"
	"sort"
	"strings"
	"unicode/utf8"

	"gopkg.in/yaml.v3"
)

// Records (contract §13.19): a repeatable group of settings. A records
// option holds an ordered list of records, each a group of typed fields
// with a Hub-assigned id (RecordIDRe). A field is an option without the
// option-only keys; the Hub addresses one record field as
// <key>/<id>/<field> (Address). The Hub stores field values flat under
// their addresses; the order and the ids are InstanceSettings.Records.

// RecordSpec is a records option's record block.
type RecordSpec struct {
	Label       string        `yaml:"label" json:"label"`
	Title       string        `yaml:"title" json:"title,omitempty"`
	Unique      []UniqueField `yaml:"unique" json:"unique,omitempty"`
	RequiresAny []string      `yaml:"requires_any" json:"requires_any,omitempty"`
	Fields      []Option      `yaml:"fields" json:"fields"`
}

// UnmarshalYAML decodes strictly (unknown keys are refused).
func (r *RecordSpec) UnmarshalYAML(n *yaml.Node) error {
	type plain RecordSpec
	return strictDecode(n, (*plain)(r))
}

// UniqueField is one record.unique entry: a string field whose values
// must differ across records (Fold "case": compared case-insensitively).
type UniqueField struct {
	Field string `yaml:"field" json:"field"`
	Fold  string `yaml:"fold" json:"fold,omitempty"` // FoldCase | FoldNone ("" = FoldNone)
}

// UnmarshalYAML decodes strictly (unknown keys are refused).
func (u *UniqueField) UnmarshalYAML(n *yaml.Node) error {
	type plain UniqueField
	return strictDecode(n, (*plain)(u))
}

// record.unique folds.
const (
	FoldCase = "case"
	FoldNone = "none"
)

// Record limits (§13.19).
const (
	RecordsMaxItems    = 256
	RecordLabelMax     = 32
	RecordTombstoneMax = 4096
)

var (
	// RecordIDRe is a record id: 8 characters of lowercase RFC 4648
	// base32 (40 random bits).
	RecordIDRe = regexp.MustCompile(`^[a-z2-7]{8}$`)
	// recordFieldKeyRe constrains record field keys.
	recordFieldKeyRe = regexp.MustCompile(`^[a-z][a-z0-9_]{0,31}$`)
	// deviceRe is a device path: /dev/ and clean segments.
	deviceRe = regexp.MustCompile(`^/dev/[A-Za-z0-9_+-][A-Za-z0-9._+-]*(/[A-Za-z0-9_+-][A-Za-z0-9._+-]*)*$`)
	// numberedRe splits a key into the text around its digit runs.
	digitsRe = regexp.MustCompile(`[0-9]+`)
)

// RecordIDPlaceholder marks the record id in a record path field's
// target.mount (exactly once, as the last segment).
const RecordIDPlaceholder = "{id}"

// recordFieldTypes are the types a record field may have.
var recordFieldTypes = map[string]bool{
	TypeString: true, TypeInt: true, TypeSize: true, TypeDuration: true, TypeBool: true, TypeEnum: true,
	TypeMultiEnum: true, TypeList: true, TypeGroup: true, TypeGroups: true, TypeUser: true, TypeUsers: true,
	TypePath: true, TypeSecret: true, TypeDevice: true,
}

// Address is the setting address of a record field (§13.19).
func Address(key, id, field string) string { return key + "/" + id + "/" + field }

// ParseAddress splits a setting address; ok is false for a plain option
// key or anything that isn't <key>/<id>/<field> with a valid key, id and
// field.
func ParseAddress(a string) (key, id, field string, ok bool) {
	parts := strings.Split(a, "/")
	if len(parts) != 3 || !OptionKeyRe.MatchString(parts[0]) || !RecordIDRe.MatchString(parts[1]) || !recordFieldKeyRe.MatchString(parts[2]) {
		return "", "", "", false
	}
	return parts[0], parts[1], parts[2], true
}

// IsAddress reports whether k is a setting address (not an option key).
func IsAddress(k string) bool {
	_, _, _, ok := ParseAddress(k)
	return ok
}

// RecordField is field f of records option o, or nil.
func (o *Option) RecordField(f string) *Option {
	if o == nil || o.Record == nil {
		return nil
	}
	for i := range o.Record.Fields {
		if o.Record.Fields[i].Key == f {
			return &o.Record.Fields[i]
		}
	}
	return nil
}

// RecordMountBase is a record path field's mount base (target.mount
// without "/{id}"), "" when it has none.
func RecordMountBase(f *Option) string {
	if f == nil || f.Target == nil {
		return ""
	}
	b, ok := strings.CutSuffix(f.Target.Mount, "/"+RecordIDPlaceholder)
	if !ok {
		return ""
	}
	return b
}

// FieldOption is field f of records option rec as a stand-alone option
// for the record id (id "" keeps the {id} placeholder): Key the field's
// address (the field key when id is ""), scope instance, target.mount
// with the id, and the records option's delivery with the field's own
// render. The Hub uses it wherever a record field acts as an option
// (values, mounts, folder uses); the validator to run the field through
// the type checks.
func FieldOption(rec, f *Option, id string) *Option {
	o := *f
	o.Key = f.Key
	if id != "" {
		o.Key = Address(rec.Key, id, f.Key)
	}
	o.Scope = ""
	o.Section = rec.Section
	if f.Target != nil {
		t := *f.Target
		if id != "" {
			t.Mount = strings.Replace(t.Mount, RecordIDPlaceholder, id, 1)
		}
		o.Target = &t
	}
	if f.Folder != nil {
		fs := *f.Folder
		o.Folder = &fs
	}
	o.Delivery = nil
	if f.Type != TypePath && f.Type != TypeDevice {
		d := Delivery{File: &FileDelivery{Name: ""}}
		for _, rd := range rec.Delivery {
			switch {
			case rd.File != nil:
				d = Delivery{File: &FileDelivery{Name: rd.File.Name, Render: f.Render}}
			case rd.Hook != "":
				d = Delivery{Hook: rd.Hook, Render: f.Render}
			}
		}
		if d.File != nil && d.File.Name == "" {
			d.File.Render = f.Render
		}
		o.Delivery = Deliveries{d}
	}
	o.Render = nil
	return &o
}

// MountOnly: records option o has no delivery and a path or device field
// (its other fields only the panel shows).
func (o *Option) MountOnly() bool {
	if o.Type != TypeRecords || len(o.Delivery) > 0 || o.Record == nil {
		return false
	}
	for i := range o.Record.Fields {
		if t := o.Record.Fields[i].Type; t == TypePath || t == TypeDevice {
			return true
		}
	}
	return false
}

// ── validation ───────────────────────────────────────────

// ErrNumberedSeries refuses option keys that differ only in a run of
// digits (§13.1, R8).
const numberedSeriesText = "a numbered series of settings: use a records option (§13.19)"

// numberedSeries reports the first pair of option keys of m that differ
// only in their digit runs ("share1_name" / "share2_name").
func numberedSeries(opts []Option) (a, b string, found bool) {
	seen := map[string]string{}
	keys := make([]string, 0, len(opts))
	for i := range opts {
		keys = append(keys, opts[i].Key)
	}
	sort.Strings(keys)
	for _, k := range keys {
		if !digitsRe.MatchString(k) {
			continue
		}
		shape := digitsRe.ReplaceAllString(k, "#")
		if first, ok := seen[shape]; ok {
			return first, k, true
		}
		seen[shape] = k
	}
	return "", "", false
}

// checkNumberedSeries refuses a numbered series of option keys.
func (v *specCheck) checkNumberedSeries() error {
	if a, b, ok := numberedSeries(v.m.Settings.Options); ok {
		return fmt.Errorf("settings %s and %s: %s", a, b, numberedSeriesText)
	}
	return nil
}

// recordOptionFields are the option fields a records option takes.
func recordsOptionOnly(o *Option) error {
	for _, f := range []fieldUse{
		{"required", o.Required}, {"default", o.Default != nil}, {"privileged", o.Privileged},
		{"setup", o.Setup}, {"fixed_after_start", o.FixedAfterStart}, {"profiles", o.Profiles != nil},
		{"group_values", o.GroupValues != nil}, {"resolve", o.Resolve != ""}, {"resolve_choices", o.ResolveChoices != nil},
		{"self_visible", o.SelfVisible != nil}, {"admin_override", o.AdminOverride}, {"unique", o.Unique},
		{"requires", o.Requires != nil}, {"requires_any", o.RequiresAny != nil}, {"items", o.Items != nil},
		{"pattern", o.Pattern != ""}, {"format", o.Format != ""}, {"target", o.Target != nil},
		{"folder", o.Folder != nil}, {"checks", o.Checks != nil}, {"generate", o.Generate != nil},
		{"reserved", o.Reserved != nil}, {"render", o.Render != nil}, {"mode", o.Mode != ""},
		{"folder_only", o.FolderOnly},
	} {
		if f.on {
			return fmt.Errorf("a records option takes no %s (its fields do: record.fields)", f.name)
		}
	}
	return nil
}

// fieldOnlyRefused refuses the option-only keys on a record field.
func fieldOnlyRefused(f *Option) error {
	for _, x := range []fieldUse{
		{"scope", f.Scope != ""}, {"section", f.Section != ""}, {"delivery", f.Delivery != nil},
		{"group_values", f.GroupValues != nil}, {"resolve", f.Resolve != ""}, {"resolve_choices", f.ResolveChoices != nil},
		{"setup", f.Setup}, {"fixed_after_start", f.FixedAfterStart}, {"profiles", f.Profiles != nil},
		{"self_visible", f.SelfVisible != nil}, {"admin_override", f.AdminOverride}, {"privileged", f.Privileged},
		{"requires_any", f.RequiresAny != nil}, {"record", f.Record != nil}, {"writes_as", f.WritesAs != nil},
		{"needs", f.Needs != ""},
	} {
		if x.on {
			return fmt.Errorf("%s is an option key, not a record field's (record.requires_any goes on the record)", x.name)
		}
	}
	return nil
}

// records checks records option o (§13.19). Its fields go through the
// type checks with the option's delivery (FieldOption): Registry's
// CheckOption runs them.
func (v *specCheck) records(o *Option) error {
	if o.EffectiveScope() != ScopeInstance {
		return fmt.Errorf("a records option must have scope instance")
	}
	if err := recordsOptionOnly(o); err != nil {
		return err
	}
	if o.MaxItems == nil {
		return fmt.Errorf("a records option needs max_items (1-%d): every record set has a bound", RecordsMaxItems)
	}
	if *o.MaxItems < 1 || *o.MaxItems > RecordsMaxItems {
		return fmt.Errorf("max_items %d must be 1-%d", *o.MaxItems, RecordsMaxItems)
	}
	if o.MinItems != nil && (*o.MinItems < 0 || *o.MinItems > *o.MaxItems) {
		return fmt.Errorf("min_items %d must be 0-%d (at most max_items)", *o.MinItems, *o.MaxItems)
	}
	r := o.Record
	if r == nil {
		return fmt.Errorf("a records option needs record: {label, fields}")
	}
	if r.Label == "" || utf8.RuneCountInString(r.Label) > RecordLabelMax || HasControlChars(r.Label) {
		return fmt.Errorf("record.label must be a single non-empty line of at most %d characters", RecordLabelMax)
	}
	if len(r.Fields) == 0 {
		return fmt.Errorf("record.fields: a record needs at least one field")
	}
	fields := map[string]*Option{}
	for i := range r.Fields {
		f := &r.Fields[i]
		if !recordFieldKeyRe.MatchString(f.Key) {
			return fmt.Errorf("record field %s: key must match %s", f.Key, recordFieldKeyRe)
		}
		if fields[f.Key] != nil {
			return fmt.Errorf("record field %s: declared twice", f.Key)
		}
		fields[f.Key] = f
	}
	if a, b, ok := numberedSeries(r.Fields); ok {
		return fmt.Errorf("record fields %s and %s: %s", a, b, numberedSeriesText)
	}
	if err := v.recordsDelivery(o); err != nil {
		return err
	}
	bases := map[string]string{} // service\x00base → field
	for i := range r.Fields {
		f := &r.Fields[i]
		if err := v.recordField(o, f, fields, bases); err != nil {
			return fmt.Errorf("record field %s: %w", f.Key, err)
		}
	}
	if r.Title != "" {
		if t := fields[r.Title]; t == nil || t.Type != TypeString {
			return fmt.Errorf("record.title %s must name a string field of the record", r.Title)
		}
	}
	seen := map[string]bool{}
	for _, u := range r.Unique {
		if t := fields[u.Field]; t == nil || t.Type != TypeString {
			return fmt.Errorf("record.unique: %s must name a string field of the record", u.Field)
		}
		if seen[u.Field] {
			return fmt.Errorf("record.unique: %s is listed twice", u.Field)
		}
		seen[u.Field] = true
		switch u.Fold {
		case "", FoldCase, FoldNone:
		default:
			return fmt.Errorf("record.unique: %s: fold %q must be case or none", u.Field, u.Fold)
		}
	}
	for _, k := range r.RequiresAny {
		if fields[k] == nil {
			return fmt.Errorf("record.requires_any: %s is not a field of the record", k)
		}
	}
	return nil
}

// recordsDelivery: exactly one file or hook delivery (none for a
// mount-only option), never env, claim or header.
func (v *specCheck) recordsDelivery(o *Option) error {
	n := 0
	hook := false
	for _, d := range o.Delivery {
		switch {
		case d.Env != "":
			return fmt.Errorf("a records option can't be delivered through env (compose can't iterate over it): deliver it to a data file or a hook")
		case d.Claim != nil, d.Header != nil:
			return fmt.Errorf("a records option is delivered to exactly one data file or hook")
		case d.Render != nil:
			return fmt.Errorf("a records option's delivery takes no render: each field has its own render")
		case d.File != nil:
			n++
			f := v.files_[d.File.Name]
			if f == nil {
				return fmt.Errorf("file %s is not declared in files", d.File.Name)
			}
			if d.File.Field != "" || d.File.Render != nil {
				return fmt.Errorf("file %s: a records option's delivery takes no field or render (each field has its own render)", d.File.Name)
			}
			hook = hook || f.OnMembershipChange == MembershipHook
			if f.EffectiveFormat() == FormatTSV {
				for i := range o.Record.Fields {
					if o.Record.Fields[i].Type == TypeSecret {
						return fmt.Errorf("file %s is tsv: a secret field (%s) goes only to a JSON file's %s.secrets.json", d.File.Name, o.Record.Fields[i].Key, d.File.Name)
					}
				}
			}
		case d.Hook != "":
			n++
			h := v.hooks_[d.Hook]
			if h == nil {
				return fmt.Errorf("hook %s is not declared in hooks", d.Hook)
			}
			if h.IsAI() || h.IsVPN() {
				return fmt.Errorf("hook %s is an ai or vpn hook: no option delivers to it", d.Hook)
			}
			hook = true
		}
	}
	mountOnly := false
	for i := range o.Record.Fields {
		if t := o.Record.Fields[i].Type; t == TypePath || t == TypeDevice {
			mountOnly = true
		}
	}
	switch {
	case n > 1:
		return fmt.Errorf("a records option is delivered to exactly one data file or hook")
	case n == 0 && !mountOnly:
		return fmt.Errorf("a records option needs one file or hook delivery (only a mount-only one, with path or device fields, may have none)")
	}
	live := o.Applies == AppliesLive
	for i := range o.Record.Fields {
		live = live || o.Record.Fields[i].Applies == AppliesLive
	}
	if live && !hook {
		return fmt.Errorf("applies: live means a hook applies it: deliver the records to a hook (or a file with on_membership_change: hook)")
	}
	if o.Applies == AppliesReload && v.m.Reload == nil {
		return fmt.Errorf("applies: reload needs the template's reload action")
	}
	return nil
}

// recordField checks one field f of records option o.
func (v *specCheck) recordField(o, f *Option, fields map[string]*Option, bases map[string]string) error {
	if repl, ok := oldTypes[f.Type]; ok {
		return fmt.Errorf("type %s is template contract v2: %s", f.Type, repl)
	}
	switch {
	case f.Type == TypeRecords:
		return fmt.Errorf("a record field can't be records (no nesting)")
	case f.Type == TypePersonSecret || f.Type == TypePersonID || f.Type == TypeVerifiedEmail:
		return fmt.Errorf("a record field can't be %s (one value per person: an option of its own)", f.Type)
	case f.Type == TypeFolder:
		return errors.New(FolderTypeRefusal)
	case !recordFieldTypes[f.Type]:
		return fmt.Errorf("unknown type %q", f.Type)
	}
	if err := fileSharingFields(f); err != nil {
		return err
	}
	if err := fieldOnlyRefused(f); err != nil {
		return err
	}
	if f.Label == "" || utf8.RuneCountInString(f.Label) > 64 || HasControlChars(f.Label) {
		return fmt.Errorf("label must be a single non-empty line of at most 64 characters")
	}
	if len(f.Description) > 500 || strings.ContainsFunc(f.Description, func(r rune) bool { return r != '\n' && IsControlRune(r) }) {
		return fmt.Errorf("description must be at most 500 characters, without control characters")
	}
	if f.Applies != "" && !appliesValues[f.Applies] {
		return fmt.Errorf("applies %q must be live, reload, next_request, next_sign_in, restart or account_creation", f.Applies)
	}
	if f.Applies == AppliesNextRequest || f.Applies == AppliesNextSignIn || f.Applies == AppliesAccountCreation {
		return fmt.Errorf("applies %s is for per-person deliveries: a record field applies live, reload or restart", f.Applies)
	}
	if f.Applies == AppliesReload && v.m.Reload == nil {
		return fmt.Errorf("applies: reload needs the template's reload action")
	}
	for _, k := range f.Requires {
		if k == f.Key {
			return fmt.Errorf("requires names itself")
		}
		if fields[k] == nil {
			return fmt.Errorf("requires %s: not a field of the record", k)
		}
	}
	if f.Unique && f.Type != TypeList {
		return fmt.Errorf("unique is for list fields (record.unique compares fields across records)")
	}
	if f.Generate != nil && f.Type != TypeSecret {
		return fmt.Errorf("generate is for secret fields")
	}
	if err := checkRecordRender(f); err != nil {
		return err
	}
	if f.Render != nil && f.Render.ExpandMembers && !recordsFileDelivered(o) {
		return fmt.Errorf("render.expand_members needs the records' file delivery (a data file holds the members)")
	}
	if f.FolderOnly && f.Type != TypePath {
		return fmt.Errorf("folder_only is for path fields")
	}
	switch f.Type {
	case TypePath:
		if err := v.recordPath(o, f, fields, bases); err != nil {
			return err
		}
	case TypeDevice:
		if err := v.recordDevice(f); err != nil {
			return err
		}
	default:
		if f.Target != nil || f.Folder != nil || f.Mode != "" {
			return fmt.Errorf("target, folder and mode are for path and device fields")
		}
	}
	fo := FieldOption(o, f, "")
	if err := v.checks(fo); err != nil {
		return err
	}
	if f.Type == TypeDevice {
		return nil
	}
	return v.pathAndSecret(fo)
}

// checkRecordRender: a field's render takes the per-field keys only.
func checkRecordRender(f *Option) error {
	rd := f.Render
	if rd == nil {
		return nil
	}
	if rd.Format != "" {
		return fmt.Errorf("render.format is refused on a record field: the record format is fixed (§13.7)")
	}
	if rd.ExpandMembers && f.Type != TypeGroup && f.Type != TypeGroups {
		return fmt.Errorf("render.expand_members is for group and groups fields")
	}
	return nil
}

// recordsFileDelivered: records option o is delivered to a data file.
func recordsFileDelivered(o *Option) bool {
	for _, d := range o.Delivery {
		if d.File != nil {
			return true
		}
	}
	return false
}

// recordPath checks a record path field: required, target.mount
// <base>/{id} on a tmpfs base of its service, no overlap, folder block
// rules of a record (no gid_env, no must_own, read_only_from a bool).
func (v *specCheck) recordPath(o, f *Option, fields map[string]*Option, bases map[string]string) error {
	if !f.Required {
		return fmt.Errorf("a record path field must be required: true (a record never owns a Docker volume)")
	}
	if f.Default != nil {
		return fmt.Errorf("a record path field takes no default")
	}
	if f.Target == nil {
		return fmt.Errorf("a path field needs a target {service, mount}")
	}
	if !v.services[f.Target.Service] {
		return fmt.Errorf("target service %q is not in compose.yml", f.Target.Service)
	}
	m := f.Target.Mount
	if strings.Count(m, RecordIDPlaceholder) != 1 || !strings.HasSuffix(m, "/"+RecordIDPlaceholder) {
		return fmt.Errorf("target mount %q must hold {id} exactly once, as its last segment (e.g. /shares/{id})", m)
	}
	base := RecordMountBase(f)
	if !validMount(base) || strings.ContainsAny(base, "{}") {
		return fmt.Errorf("target mount %q: the base %q must be an absolute, clean container path (no ':')", m, base)
	}
	if !v.tmpfsOn(f.Target.Service, base) {
		return fmt.Errorf("target mount %q: %s must be a tmpfs of service %s (so only mounted records have anything to serve)", m, base, f.Target.Service)
	}
	for _, other := range v.m.Settings.Options {
		if other.Type == TypePath && other.Target != nil && other.Target.Service == f.Target.Service && nested(other.Target.Mount, base) {
			return fmt.Errorf("target mount %q overlaps setting %s's target %s on service %s", m, other.Key, other.Target.Mount, f.Target.Service)
		}
	}
	for _, df := range v.m.Files {
		if df.Service == f.Target.Service && nested(df.Mount, base) {
			return fmt.Errorf("target mount %q overlaps files[%s] (%s) on service %s", m, df.Name, df.Mount, f.Target.Service)
		}
	}
	for k, w := range bases {
		svc, b, _ := strings.Cut(k, "\x00")
		if svc == f.Target.Service && nested(b, base) {
			return fmt.Errorf("target mount %q overlaps record field %s's base %s on service %s", m, w, b, svc)
		}
	}
	bases[f.Target.Service+"\x00"+base] = o.Key + "." + f.Key
	if fd := f.Folder; fd != nil {
		if fd.Join() == JoinGIDEnv {
			return fmt.Errorf("folder.joins_group: gid_env can't be per record (compose can't name per-record variables): use group_add or template")
		}
		if fd.MustOwn {
			return fmt.Errorf("folder.must_own is not for record fields")
		}
		if fd.ReadOnlyFrom != "" {
			if b := fields[fd.ReadOnlyFrom]; b == nil || b.Type != TypeBool {
				return fmt.Errorf("folder.read_only_from %s must name a bool field of the record", fd.ReadOnlyFrom)
			}
		}
		if err := v.folderOption(FieldOption(o, f, "")); err != nil {
			return err
		}
	}
	return nil
}

// recordDevice checks a device field.
func (v *specCheck) recordDevice(f *Option) error {
	if f.Target == nil || f.Target.Service == "" {
		return fmt.Errorf("a device field needs target: {service}")
	}
	if !v.services[f.Target.Service] {
		return fmt.Errorf("target service %q is not in compose.yml", f.Target.Service)
	}
	if f.Target.Mount != "" {
		return fmt.Errorf("a device field's target takes no mount: the device has the same path in the container")
	}
	switch f.Mode {
	case "ro", "rw":
	default:
		return fmt.Errorf("a device field needs mode: ro or rw")
	}
	if f.Folder != nil {
		return fmt.Errorf("folder is for path fields")
	}
	if f.Default != nil {
		return fmt.Errorf("a device field takes no default")
	}
	return nil
}

// tmpfsOn reports whether service svc of the compose file has a tmpfs
// at dir (the service's tmpfs: list, or a long-syntax volume of type
// tmpfs).
func (v *specCheck) tmpfsOn(svc, dir string) bool {
	var doc struct {
		Services map[string]struct {
			Tmpfs   yaml.Node   `yaml:"tmpfs"`
			Volumes []yaml.Node `yaml:"volumes"`
		} `yaml:"services"`
	}
	if yaml.Unmarshal(v.compose, &doc) != nil {
		return false
	}
	s, ok := doc.Services[svc]
	if !ok {
		return false
	}
	var entries []string
	switch s.Tmpfs.Kind {
	case yaml.ScalarNode:
		entries = append(entries, s.Tmpfs.Value)
	case yaml.SequenceNode:
		for _, e := range s.Tmpfs.Content {
			entries = append(entries, e.Value)
		}
	}
	for _, e := range entries {
		if p, _, _ := strings.Cut(e, ":"); path.Clean(p) == dir {
			return true
		}
	}
	for _, vn := range s.Volumes {
		if vn.Kind != yaml.MappingNode {
			continue
		}
		var lv struct {
			Type   string `yaml:"type"`
			Target string `yaml:"target"`
		}
		if vn.Decode(&lv) == nil && lv.Type == "tmpfs" && path.Clean(lv.Target) == dir {
			return true
		}
	}
	return false
}

// DeviceRefusal is why a device path value can't be passed ("" = it
// can): the form (deviceRe, no ..) and the deny list (§13.2 device).
func DeviceRefusal(p string) string {
	if !deviceRe.MatchString(p) || strings.Contains(p, "..") {
		return "must be a device path under /dev/ (letters, digits and . _ + - in each segment, no ..)"
	}
	for _, d := range deniedDevices {
		if p == d {
			return p + " is never passed to an app"
		}
	}
	for _, pre := range deniedDevicePrefixes {
		if p == pre || strings.HasPrefix(p, pre+"/") {
			return p + " is never passed to an app"
		}
	}
	if strings.HasPrefix(p, "/dev/vhost-") || ttyRe.MatchString(p) {
		return p + " is never passed to an app"
	}
	return ""
}

var (
	deniedDevices = []string{"/dev/mem", "/dev/kmem", "/dev/port", "/dev/kmsg", "/dev/console", "/dev/null", "/dev/zero",
		"/dev/full", "/dev/random", "/dev/urandom", "/dev/fuse", "/dev/kvm", "/dev/net/tun", "/dev/mapper/control", "/dev/tty"}
	deniedDevicePrefixes = []string{"/dev/shm", "/dev/pts", "/dev/mqueue"}
	// ttyRe: the virtual consoles (/dev/tty0 …); serial adapters
	// (/dev/ttyUSB0, /dev/ttyACM0) stay possible.
	ttyRe = regexp.MustCompile(`^/dev/tty[0-9]+$`)
)

// RecordsOptions are t's records options.
func (m *Manifest) RecordsOptions() []*Option {
	var out []*Option
	opts := m.Options()
	for i := range opts {
		if opts[i].Type == TypeRecords {
			out = append(out, &opts[i])
		}
	}
	return out
}

// HasDeviceFields: some records option of m has a device field.
func (m *Manifest) HasDeviceFields() bool {
	for _, o := range m.RecordsOptions() {
		for i := range o.Record.Fields {
			if o.Record.Fields[i].Type == TypeDevice {
				return true
			}
		}
	}
	return false
}
