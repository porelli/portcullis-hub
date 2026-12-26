package directory

import (
	"context"
	"fmt"
	"net/http"
	"regexp"
	"slices"
	"sort"
	"strings"
	"unicode/utf8"

	"github.com/portcullis/hub/internal/lldap"
	"github.com/portcullis/hub/internal/rules"
)

// LLDAP built-in attributes that can't be used as field names, with the
// names LLDAP's LDAP side reads as them (v0.6.3,
// crates/ldap/src/core/utils.rs map_user_field): a field named givenname
// would be served over LDAP as first_name, entryuuid as the uuid, ….
var lldapBuiltins = map[string]bool{
	"mail": true, "uid": true, "display_name": true, "first_name": true,
	"last_name": true, "avatar": true, "creation_date": true, "uuid": true, "user_id": true,
	// LDAP-side aliases.
	"memberof": true, "ismemberof": true, "objectclass": true, "dn": true,
	"distinguishedname": true, "entrydn": true, "id": true, "email": true,
	"cn": true, "displayname": true, "givenname": true, "firstname": true,
	"sn": true, "lastname": true, "jpegphoto": true, "creationdate": true,
	"createtimestamp": true, "modifytimestamp": true, "modifydate": true,
	"modified_date": true, "pwdchangedtime": true, "passwordmodifydate": true,
	"password_modified_date": true, "entryuuid": true,
}

// fieldNameRe matches valid field names (contract §4.1): lowercase
// letters and digits, starting with a letter, '_' only between two of them
// (no leading, trailing or doubled '_'), so the header mapping ('_' → '-')
// is injective and always gives a valid header name. Length: maxFieldName.
var fieldNameRe = regexp.MustCompile(`^[a-z][a-z0-9]*(_[a-z0-9]+)*$`)

// IsFieldName reports whether name is a valid custom field name (the
// Portcullis MCP checks names before a confirmation shows them).
func IsFieldName(name string) bool { return validFieldName(name) }

// maxFieldName bounds a field name's length.
const maxFieldName = 31

func validFieldName(name string) bool {
	return len(name) <= maxFieldName && fieldNameRe.MatchString(name)
}

// CreateField creates a custom field.
// Admins only.
func (s *Service) CreateField(ctx context.Context, c *Caller, f Field) error {
	f.Name = strings.TrimSpace(f.Name)
	f.Label = strings.TrimSpace(f.Label)
	detail := fmt.Sprintf("kind=%s multi=%v admin_only=%v", f.Kind, f.Multi, f.AdminOnly)
	return s.run(ctx, c, permAdmin, "field.create", f.Name, &detail, func() error {
		if s.Store == nil {
			return &Error{Status: http.StatusServiceUnavailable, Msg: "custom fields not configured"}
		}
		if reservedAttr(f.Name) {
			return refuse("field names starting with \"ps_\" are reserved: their LLDAP attribute (%q…) is one of the Hub's per-person setting attributes", ReservedAttrPrefix)
		}
		if !validFieldName(f.Name) {
			return invalid("invalid field name: 1-31 lowercase letters and digits, starting with a letter; '_' only between two of them (not at the end, not doubled)")
		}
		if lldapBuiltins[f.Name] {
			return invalid("field name %q is reserved (LLDAP built-in attribute)", f.Name)
		}
		if f.Label == "" {
			return invalid("label is required")
		}
		if utf8.RuneCountInString(f.Label) > 64 {
			return invalid("label must be at most 64 characters")
		}
		if f.Kind != FieldKindText && f.Kind != FieldKindList && f.Kind != FieldKindPerson {
			return invalid("kind must be %q, %q or %q", FieldKindText, FieldKindList, FieldKindPerson)
		}
		if f.Kind == FieldKindPerson && f.Multi {
			return invalid("person fields cannot be multi-valued")
		}
		if f.Kind == FieldKindList {
			trimmed, err := validateListValues(f.Values)
			if err != nil {
				return err
			}
			f.Values = trimmed
		} else {
			// Non-list kinds must have empty Values
			if len(f.Values) > 0 {
				return invalid("%s fields must not have values", f.Kind)
			}
		}

		// Check for duplicates in directory.yaml
		cfg, err := s.Store.Load()
		if err != nil {
			return fmt.Errorf("load directory.yaml: %w", err)
		}
		for _, existing := range cfg.Fields {
			if existing.Name == f.Name {
				return refuse("field %q already exists", f.Name)
			}
		}

		// Check if attribute already exists in LLDAP (the field's LLDAP
		// name: '_' → '-', LLDAP refuses '_')
		attr := lldap.FieldAttrName(f.Name)
		attrs, err := s.LLDAP.UserAttributes(ctx)
		if err != nil {
			return &Error{Status: http.StatusBadGateway, Msg: err.Error()}
		}
		for _, a := range attrs {
			if strings.EqualFold(a.Name, attr) {
				return refuse("LLDAP attribute %q already exists", attr)
			}
		}

		// Create in LLDAP first
		isList := f.Multi
		if err := s.LLDAP.AddUserAttribute(ctx, attr, isList); err != nil {
			return &Error{Status: http.StatusBadGateway, Msg: fmt.Sprintf("creating LLDAP attribute: %v", err)}
		}

		// Then save to directory.yaml
		cfg.Fields = append(cfg.Fields, f)
		if err := s.Store.Save(cfg); err != nil {
			// Best-effort rollback: delete the LLDAP attribute
			if derr := s.LLDAP.DeleteUserAttribute(ctx, attr); derr != nil {
				return fmt.Errorf("saving directory.yaml failed (%v) and rolling back the LLDAP attribute failed (%v): manually delete attribute %q in LLDAP", err, derr, attr)
			}
			return fmt.Errorf("save directory.yaml: %w", err)
		}
		return nil
	})
}

// FieldPatch changes some of a field's properties; nil = keep. Kind and
// Multi are immutable: if set they must equal the field's.
type FieldPatch struct {
	Label         *string
	Kind          *FieldKind
	Values        []string // nil = keep; empty non-nil = no values
	Multi         *bool
	ShareWithApps *bool
	AdminOnly     *bool
}

// UpdateField replaces a field's mutable properties (Label, Values,
// ShareWithApps, AdminOnly) with f's. Kind and Multi are immutable.
// Admins only.
func (s *Service) UpdateField(ctx context.Context, c *Caller, f Field) error {
	values := f.Values
	if values == nil {
		values = []string{}
	}
	_, err := s.PatchField(ctx, c, f.Name, FieldPatch{Label: &f.Label, Kind: &f.Kind, Values: values, Multi: &f.Multi, ShareWithApps: &f.ShareWithApps, AdminOnly: &f.AdminOnly})
	return err
}

// PatchField applies p to the field name, merged with the stored field
// inside the lock (concurrent patches don't undo each other), and returns
// the field as stored. Admins only.
func (s *Service) PatchField(ctx context.Context, c *Caller, name string, p FieldPatch) (*Field, error) {
	name = strings.TrimSpace(name)
	var changes []string
	detail := ""
	var stored *Field
	err := s.run(ctx, c, permAdmin, "field.update", name, &detail, func() error {
		if s.Store == nil {
			return &Error{Status: http.StatusServiceUnavailable, Msg: "custom fields not configured"}
		}
		cfg, err := s.Store.Load()
		if err != nil {
			return fmt.Errorf("load directory.yaml: %w", err)
		}

		// Find existing field
		idx := -1
		var existing Field
		for i, field := range cfg.Fields {
			if field.Name == name {
				idx = i
				existing = field
				break
			}
		}
		if idx == -1 {
			return notFound("field %q not found", name)
		}

		// Kind and Multi are immutable
		if p.Kind != nil && existing.Kind != *p.Kind {
			return invalid("field kind cannot be changed (was %q)", existing.Kind)
		}
		if p.Multi != nil && existing.Multi != *p.Multi {
			return invalid("field multi cannot be changed (was %v)", existing.Multi)
		}
		f := existing
		f.Values = append([]string(nil), existing.Values...)
		if p.Label != nil {
			f.Label = *p.Label
		}
		if p.Values != nil {
			f.Values = p.Values
		}
		if p.ShareWithApps != nil {
			f.ShareWithApps = *p.ShareWithApps
		}
		if p.AdminOnly != nil {
			f.AdminOnly = *p.AdminOnly
		}
		f.Label = strings.TrimSpace(f.Label)
		if f.Label == "" {
			return invalid("label is required")
		}
		if utf8.RuneCountInString(f.Label) > 64 {
			return invalid("label must be at most 64 characters")
		}
		if f.Kind == FieldKindList {
			trimmed, err := validateListValues(f.Values)
			if err != nil {
				return err
			}
			f.Values = trimmed
		} else if len(f.Values) > 0 {
			// Non-list kinds must have empty Values
			return invalid("%s fields must not have values", f.Kind)
		} else {
			f.Values = nil
		}

		// Track changes
		if existing.Label != f.Label {
			changes = append(changes, "label")
		}
		if existing.AdminOnly != f.AdminOnly {
			changes = append(changes, fmt.Sprintf("admin_only=%v", f.AdminOnly))
		}
		if existing.ShareWithApps != f.ShareWithApps {
			changes = append(changes, fmt.Sprintf("share_with_apps=%v", f.ShareWithApps))
		}

		// Check if turning off AdminOnly while field is guarded
		if existing.AdminOnly && !f.AdminOnly {
			// Groups with "Allow any profile field…" on don't hold it.
			var groups []string
			for _, g := range s.guardedFields(cfg)[f.Name] {
				if !s.anyFieldAllowed(cfg, g) {
					groups = append(groups, g)
				}
			}
			if len(groups) > 0 {
				return refuse("cannot turn off admin-only: field is used by %s (a protected/permission/app-admin group)", strings.Join(groups, ", "))
			}
		}

		// Check if removing list values that are in use (always compute for list kinds)
		if f.Kind == FieldKindList {
			removed := make(map[string]bool)
			kept := make(map[string]bool)
			for _, v := range f.Values {
				kept[strings.ToLower(v)] = true
			}
			for _, v := range existing.Values {
				if !kept[strings.ToLower(v)] {
					removed[strings.ToLower(v)] = true
				}
			}
			// Track added/removed values
			if len(removed) > 0 || len(kept) > len(existing.Values) {
				var added []string
				existingSet := make(map[string]bool)
				for _, v := range existing.Values {
					existingSet[strings.ToLower(v)] = true
				}
				for _, v := range f.Values {
					if !existingSet[strings.ToLower(v)] {
						added = append(added, v)
					}
				}
				if len(added) > 0 {
					changes = append(changes, fmt.Sprintf("values+%v", added))
				}
				if len(removed) > 0 {
					var removedList []string
					for k := range removed {
						removedList = append(removedList, k)
					}
					sort.Strings(removedList)
					changes = append(changes, fmt.Sprintf("values-%v", removedList))
				}
			}

			// Check if any removed value is used in rules
			if len(removed) > 0 {
				var usingGroups []string
				for groupName, gc := range cfg.Groups {
					if gc == nil || gc.Rule == nil {
						continue
					}
					// Check if rule references this field
					if !containsString(rules.Fields(gc.Rule), f.Name) {
						continue
					}
					// Check if rule uses any removed value
					if usesRemovedValue(gc.Rule, f.Name, removed) {
						usingGroups = append(usingGroups, groupName)
					}
				}
				if len(usingGroups) > 0 {
					sort.Strings(usingGroups)
					return refuse("cannot remove list values: used in rules of %s", strings.Join(usingGroups, ", "))
				}
			}
		}

		// Update
		cfg.Fields[idx] = f
		if err := s.Store.Save(cfg); err != nil {
			return fmt.Errorf("save directory.yaml: %w", err)
		}
		if len(changes) > 0 {
			detail = strings.Join(changes, " ")
		}
		stored = &f
		return nil
	})
	if err != nil {
		return nil, err
	}
	return stored, nil
}

// DeleteField deletes a field. confirm must equal the field name.
// Admins only.
func (s *Service) DeleteField(ctx context.Context, c *Caller, name, confirm string) error {
	name = strings.TrimSpace(name)
	confirm = strings.TrimSpace(confirm)
	return s.run(ctx, c, permAdmin, "field.delete", name, nil, func() error {
		if s.Store == nil {
			return &Error{Status: http.StatusServiceUnavailable, Msg: "custom fields not configured"}
		}
		if confirm != name {
			return invalid("type the field name to confirm")
		}

		cfg, err := s.Store.Load()
		if err != nil {
			return fmt.Errorf("load directory.yaml: %w", err)
		}

		// Find field
		idx := -1
		for i, field := range cfg.Fields {
			if field.Name == name {
				idx = i
				break
			}
		}
		if idx == -1 {
			return notFound("field %q not found", name)
		}

		// Check if field is used in any rule
		var usingGroups []string
		for groupName, gc := range cfg.Groups {
			if gc != nil && gc.Rule != nil && containsString(rules.Fields(gc.Rule), name) {
				usingGroups = append(usingGroups, groupName)
			}
		}
		if len(usingGroups) > 0 {
			sort.Strings(usingGroups)
			return refuseUsedBy(usingGroups, "field is used in rules of %s", strings.Join(usingGroups, ", "))
		}

		// Delete from directory.yaml first
		cfg.Fields = append(cfg.Fields[:idx], cfg.Fields[idx+1:]...)
		if err := s.Store.Save(cfg); err != nil {
			return fmt.Errorf("save directory.yaml: %w", err)
		}

		// Then delete from LLDAP (deleting the attribute drops all values)
		attr := lldap.FieldAttrName(name)
		if err := s.LLDAP.DeleteUserAttribute(ctx, attr); err != nil {
			return &Error{Status: http.StatusBadGateway, Msg: fmt.Sprintf("deleting LLDAP attribute failed (%v): the LLDAP attribute %q is left behind and must be removed (portcullis lldap-ui) before re-creating the field", err, attr)}
		}

		return nil
	})
}

// guardedFields maps each field referenced by the rule of a guarding
// group (administrator, permission, app admin or privileged-value group)
// to those groups, sorted. These fields must remain admin-only.
func (s *Service) guardedFields(cfg *Config) map[string][]string {
	guarded := make(map[string][]string)
	for groupName := range s.guardingGroups(cfg) {
		gc := cfg.Groups[groupName]
		if gc == nil || gc.Rule == nil {
			continue
		}
		for _, field := range rules.Fields(gc.Rule) {
			if !slices.Contains(guarded[field], groupName) {
				guarded[field] = append(guarded[field], groupName)
			}
		}
	}
	for f := range guarded {
		sort.Strings(guarded[f])
	}
	return guarded
}

// validateListValues checks that list values are non-empty, trimmed, and unique (case-insensitive).
// Returns a new slice with trimmed values (does not mutate the input).
func validateListValues(values []string) ([]string, error) {
	seen := make(map[string]string) // lowercase -> original
	result := make([]string, len(values))
	for i, v := range values {
		trimmed := strings.TrimSpace(v)
		if trimmed == "" {
			return nil, invalid("list values must not be empty or blank")
		}
		lower := strings.ToLower(trimmed)
		if orig, ok := seen[lower]; ok {
			return nil, invalid("duplicate list value: %q and %q (case-insensitive)", orig, trimmed)
		}
		seen[lower] = trimmed
		result[i] = trimmed
	}
	return result, nil
}

// containsString reports whether slice contains s.
func containsString(slice []string, s string) bool {
	for _, v := range slice {
		if v == s {
			return true
		}
	}
	return false
}

// usesRemovedValue checks if a rule uses any of the removed values (case-insensitive).
func usesRemovedValue(e *rules.Expr, fieldName string, removed map[string]bool) bool {
	if e.Field == fieldName {
		for _, v := range e.Values {
			if removed[strings.ToLower(v)] {
				return true
			}
		}
	}
	for _, item := range e.Items {
		if usesRemovedValue(item, fieldName, removed) {
			return true
		}
	}
	return false
}
