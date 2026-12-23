package hub

import (
	"errors"
	"strings"

	"github.com/portcullis/hub/internal/templates"
)

// FieldError is a refusal that names what it concerns (§11.9, §13).
//
// Field follows the contract's grammar: for a create (§11.9) label, id,
// hosts, hosts.<router>, groups, groups.users, groups.admins,
// setup.<key>, server, priority; for settings (§13.12)
// settings.<key>, settings.<key>.group.<group>,
// settings.<key>.record.<id>.<field>, settings.<key>.person.<user>,
// ports.<key>, sign_in, sign_in_template, public_access. "" is the form
// as a whole. Field and Msg never carry a secret value: a refused secret
// names its option, never what was typed.
//
// It unwraps to the StatusError statusErr would have made, so every
// errors.As(err, *StatusError) and every status mapping sees today's
// status and message.
type FieldError struct {
	Status int
	Field  string // see above; "" = the form as a whole
	Code   string // required | invalid | taken | in_use | fixed | unknown | not_allowed | privileged | too_many | stale | syncing
	Msg    string
	cause  error
}

// The refusal codes (contract §11.9 "Refusals").
const (
	CodeRequired   = "required"
	CodeInvalid    = "invalid"
	CodeTaken      = "taken"
	CodeInUse      = "in_use"
	CodeFixed      = "fixed"
	CodeUnknown    = "unknown"
	CodeNotAllowed = "not_allowed"
	CodePrivileged = "privileged"
	CodeTooMany    = "too_many"
	CodeStale      = "stale"
	CodeSyncing    = "syncing"
)

// Error is Msg, today's refusal text unchanged.
func (e *FieldError) Error() string { return e.Msg }

// HTTPStatus is the status the refusal answers.
func (e *FieldError) HTTPStatus() int { return e.Status }

// Unwrap is the StatusError of the same status and message.
func (e *FieldError) Unwrap() error { return e.cause }

// fieldErr is statusErr's refusal naming field with code. An argument
// that is the engine guard's refusal keeps statusErr's plain 503: it is
// about the engine, not the field.
func fieldErr(status int, field, code, format string, a ...any) error {
	err := statusErr(status, format, a...)
	var se *StatusError
	if !errors.As(err, &se) || se.Status != status {
		return err
	}
	return &FieldError{Status: status, Field: field, Code: code, Msg: err.Error(), cause: err}
}

// withField gives a status refusal (a StatusError anywhere in its chain)
// field and code, keeping its status and text. nil, errors without a
// status, refusals that already name a field and anything but a 4xx are
// returned unchanged: a 5xx (a worker that can't be reached) is about the
// server, never the field the admin filled in.
func withField(err error, field, code string) error {
	if err == nil {
		return nil
	}
	var fe *FieldError
	if errors.As(err, &fe) {
		return err
	}
	var se *StatusError
	if !errors.As(err, &se) || se.Status < 400 || se.Status > 499 {
		return err
	}
	return &FieldError{Status: se.Status, Field: field, Code: code, Msg: err.Error(), cause: err}
}

// settingField is the field of option key's refusal: settings.<key>, or
// settings.<key>.record.<id>.<field> for a record field's address.
func settingField(key string) string {
	if k, id, f, ok := templates.ParseAddress(key); ok {
		return recordField(k, id, f)
	}
	return "settings." + key
}

// recordField is record id's field f of records option key.
func recordField(key, id, f string) string {
	return "settings." + key + ".record." + id + "." + f
}

// groupField is option key's row (or record) for group.
func groupField(key, group string) string {
	return "settings." + key + ".group." + group
}

// setupField is err with a settings.<key> field named setup.<key>: a
// create's setup choices are checked like a settings save (§11.9), and
// the create form names them as its setup fields.
func setupField(err error) error {
	var fe *FieldError
	if !errors.As(err, &fe) {
		return err
	}
	rest, ok := strings.CutPrefix(fe.Field, "settings.")
	if !ok {
		return err
	}
	if i := strings.IndexByte(rest, '.'); i >= 0 {
		rest = rest[:i] // a setup choice is an instance option
	}
	return &FieldError{Status: fe.Status, Field: "setup." + rest, Code: fe.Code, Msg: err.Error(), cause: err}
}

// fieldOf is err's field and code ("", "" when it names none).
func fieldOf(err error) (field, code string) {
	var fe *FieldError
	if errors.As(err, &fe) {
		return fe.Field, fe.Code
	}
	return "", ""
}
