package templates

import (
	"fmt"
	"net"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/portcullis/hub/internal/notes"
)

var (
	// IDRe constrains template / source identifiers: they end up in file
	// paths, compose project names, URLs and HTML attributes.
	IDRe = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,63}$`)
	// EnvKeyRe constrains setting / port / env keys (they become .env keys).
	EnvKeyRe = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]{0,127}$`)
	// groupRe constrains LLDAP group names published to group-gate.
	groupRe = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$`)
	// backchannelRe: an https URL on one of the instance's own hosts, no
	// query, fragment, whitespace or userinfo.
	backchannelRe = regexp.MustCompile(`^https://(\{\{HOST_[A-Z0-9_]+\}\}|[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.\{\{DOMAIN\}\})(/[A-Za-z0-9._~!$&'()*+,;=:@%/-]*)?$`)
	// postLogoutRe: backchannelRe without "*" (Keycloak's wildcard) in
	// the path; never "+" (it fails the https:// prefix).
	postLogoutRe = regexp.MustCompile(`^https://(\{\{HOST_[A-Z0-9_]+\}\}|[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.\{\{DOMAIN\}\})(/[A-Za-z0-9._~!$&'()+,;=:@%/-]*)?$`)
)

// ValidID reports whether s is an acceptable template / source identifier.
func ValidID(s string) bool { return IDRe.MatchString(s) }

// IsControlRune reports whether r is a control character in the Hub's
// sense: every Unicode Cc (C0, DEL, C1 — NEL included), the line and
// paragraph separators U+2028 / U+2029, and the bidi embedding, override
// and isolate characters U+202A–U+202E, U+2066–U+2069 (they reorder what
// an admin reads in the panel, logs and files).
func IsControlRune(r rune) bool {
	return unicode.IsControl(r) || r == 0x2028 || r == 0x2029 ||
		(r >= 0x202a && r <= 0x202e) || (r >= 0x2066 && r <= 0x2069) ||
		r == 0x200e || r == 0x200f || r == 0x061c // LRM, RLM, ALM
}

// HasControlChars reports whether s contains newlines or other control
// characters (IsControlRune) — such values would inject extra lines into
// .env / YAML files.
func HasControlChars(s string) bool { return strings.ContainsFunc(s, IsControlRune) }

// HiddenRune reports whether r is a character a person can't see as
// written: every Unicode Cc, Cf, Zl, Zp, non-ASCII Zs, variation
// selector, default-ignorable, private-use or surrogate code point, and
// every IsControlRune.
func HiddenRune(r rune) bool {
	switch {
	case r == ' ':
		return false
	case unicode.Is(unicode.Cc, r), unicode.Is(unicode.Cf, r), unicode.Is(unicode.Zl, r), unicode.Is(unicode.Zp, r), unicode.Is(unicode.Zs, r),
		unicode.Is(unicode.Variation_Selector, r), unicode.Is(unicode.Other_Default_Ignorable_Code_Point, r),
		unicode.Is(unicode.Co, r), unicode.Is(unicode.Cs, r):
		return true
	}
	return IsControlRune(r)
}

// HasHiddenText reports whether s holds a HiddenRune or is not valid
// UTF-8.
func HasHiddenText(s string) bool {
	return !utf8.ValidString(s) || strings.ContainsFunc(s, HiddenRune)
}

// validateMarkdown bounds a Markdown field (auth.notes, long_description)
// before anything renders it (contract §3): at most notes.MaxBytes,
// nesting at most notes.MaxDepth, valid UTF-8 and no hidden character
// (HiddenRune: control, bidi, zero-width, …) but newline and tab. Errors
// name field (notes.FieldError).
func validateMarkdown(field, s string) error {
	if len(s) > notes.MaxBytes {
		return notes.CheckField(field, s) // the size refusal, before any scan
	}
	if !utf8.ValidString(s) {
		return notes.FieldError(field, "is not valid UTF-8")
	}
	for i, r := range s {
		if r != '\n' && r != '\t' && HiddenRune(r) {
			return notes.FieldError(field, "has the hidden character U+%04X at byte %d (control, bidi or zero-width characters are refused)", r, i)
		}
	}
	return notes.CheckField(field, s)
}

// ValidateManifest rejects manifests whose keys/values would be unsafe to
// splice into .env files, compose overrides, the group-gate policy file or
// the UI's HTML.
func ValidateManifest(m *Manifest) error {
	if err := validateMarkdown("auth.notes", m.Auth.Notes); err != nil {
		return err
	}
	if err := validateCatalog(m); err != nil {
		return err
	}
	if err := validateMailSender(m); err != nil {
		return err
	}
	switch m.Instances {
	case "", InstancesSingle, InstancesMulti:
	default:
		return fmt.Errorf("instances %q must be multi or single", m.Instances)
	}
	switch m.Placement {
	case "", PlacementAny, PlacementPrimaryOnly:
	default:
		return fmt.Errorf("placement %q must be any or primary_only", m.Placement)
	}
	for _, k := range manifestKeys(m) {
		if ReservedVar(k) {
			return fmt.Errorf("%s is an instance variable the Hub sets — a manifest may not declare it", k)
		}
		if CoreServersVar(k) {
			return fmt.Errorf("%s is reserved for core (multiple servers) — a manifest may not declare it", k)
		}
	}
	clientKeys := map[string]string{}
	for _, c := range m.Clients {
		k := VarSuffix(c.ClientID)
		if o, ok := clientKeys[k]; ok {
			return fmt.Errorf("keycloak clients %s and %s map to the same %s%s", o, c.ClientID, varClientIDPrefix, k)
		}
		clientKeys[k] = c.ClientID
	}
	for _, p := range m.Ports {
		if !EnvKeyRe.MatchString(p.Key) {
			return fmt.Errorf("invalid port key %q", p.Key)
		}
		if p.Bind != "" && net.ParseIP(p.Bind) == nil {
			return fmt.Errorf("port %s: bind %q is not an IP address", p.Key, p.Bind)
		}
	}
	for _, v := range m.Env {
		if !EnvKeyRe.MatchString(v.Key) {
			return fmt.Errorf("invalid env key %q", v.Key)
		}
		switch v.Generate {
		case "", "random":
		case "none":
			return fmt.Errorf("env %s: generate: none is template contract v2 — declare a setting for a value the admin enters (contract §13)", v.Key)
		default:
			return fmt.Errorf("env %s: generate %q must be random (or absent)", v.Key, v.Generate)
		}
	}
	for _, c := range m.Clients {
		if c.SecretEnv != "" && !EnvKeyRe.MatchString(c.SecretEnv) {
			return fmt.Errorf("client %s: invalid secret_env %q", c.ClientID, c.SecretEnv)
		}
	}
	a := &m.Auth
	if !Methods[a.Method] {
		return fmt.Errorf("auth.method %q must be one of native-oidc, forward-auth, header-auth, mtls, custom, public", a.Method)
	}
	if err := validateNativeLogin(a); err != nil {
		return err
	}
	if a.AccessGroup != "" && !groupRe.MatchString(a.AccessGroup) {
		return fmt.Errorf("invalid auth.access_group %q", a.AccessGroup)
	}
	if a.AdminGroup != "" && !groupRe.MatchString(a.AdminGroup) {
		return fmt.Errorf("invalid auth.admin_group %q", a.AdminGroup)
	}
	if a.KeycloakAccessRole && (a.Method != "native-oidc" || a.AccessGroup == "") {
		return fmt.Errorf("auth.keycloak_access_role needs auth.method native-oidc and auth.access_group")
	}
	// The Hub enforces the access group in Keycloak for such apps
	// (AccessRoleEnforced); without one every realm user could sign in.
	if a.Method == "native-oidc" && !a.GroupAccess && a.AccessGroup == "" {
		return fmt.Errorf("auth.method native-oidc with group_access false needs auth.access_group (the Hub restricts sign-in to it in Keycloak)")
	}
	for _, c := range m.Clients {
		if u := c.BackchannelLogoutURL; u != "" && !backchannelRe.MatchString(u) {
			return fmt.Errorf("client %s: backchannel_logout_url %q must be https://{{HOST_<ROUTER>}}/<path> (or https://<sub>.{{DOMAIN}}/<path>)", c.ClientID, u)
		}
	}
	for _, c := range m.Clients {
		if c.PostLogoutRedirectURI != "" && c.PostLogoutRedirectURIs != nil {
			return fmt.Errorf("client %s: set post_logout_redirect_uri or post_logout_redirect_uris, not both", c.ClientID)
		}
		if c.PostLogoutRedirectURIs != nil && len(c.PostLogoutRedirectURIs) == 0 {
			return fmt.Errorf("client %s: post_logout_redirect_uris is empty (omit it)", c.ClientID)
		}
		for _, u := range c.PostLogoutURIs() {
			if !postLogoutRe.MatchString(u) {
				return fmt.Errorf("client %s: post-logout redirect URI %q must be https://{{HOST_<ROUTER>}}/<path> (or https://<sub>.{{DOMAIN}}/<path>), no wildcard, query or fragment", c.ClientID, u)
			}
		}
	}
	if m.Hosts != nil && len(m.Hosts.Immutable) == 0 && len(m.Hosts.Reasons) == 0 {
		return fmt.Errorf("hosts: list at least one immutable router or one reason (or omit hosts)")
	}
	// Validate hosts.reasons values: one line, ≤ 200 runes, no control chars.
	for router, reason := range m.GetReasons() {
		if reason == "" {
			return fmt.Errorf("hosts.reasons[%s]: reason is empty", router)
		}
		if utf8.RuneCountInString(reason) > 200 {
			return fmt.Errorf("hosts.reasons[%s]: reason is %d runes, at most 200 allowed", router, utf8.RuneCountInString(reason))
		}
		if HasControlChars(reason) {
			return fmt.Errorf("hosts.reasons[%s]: reason has a control character (newlines are not allowed)", router)
		}
	}
	if len(a.AdminPaths) > 0 && a.AdminGroup == "" {
		return fmt.Errorf("auth.admin_paths requires auth.admin_group")
	}
	for i, p := range a.AdminPaths {
		norm, err := ValidateAdminPath(p)
		if err != nil {
			return fmt.Errorf("auth.admin_paths[%d]: %w", i, err)
		}
		a.AdminPaths[i] = norm
	}
	if err := ValidateIdentityHeaders(a.IdentityHeaders); err != nil {
		return err
	}
	return ValidatePublicAccess(a)
}

// manifestKeys are the env names a manifest declares: env keys, the
// settings' env deliveries and port keys.
func manifestKeys(m *Manifest) []string {
	var ks []string
	for _, v := range m.Env {
		ks = append(ks, v.Key)
	}
	if m.Settings != nil {
		for i := range m.Settings.Options {
			ks = append(ks, m.Settings.Options[i].EnvNames()...)
		}
	}
	for _, p := range m.Ports {
		ks = append(ks, p.Key, p.Key+"_BIND")
	}
	return ks
}

// validateNativeLogin: auth.native_login is for apps without SSO (method
// custom): an SSO app must never be offered a way around the gateway.
func validateNativeLogin(a *Auth) error {
	nl := a.NativeLogin
	if nl == nil {
		return nil
	}
	if a.Method != "custom" {
		return fmt.Errorf("auth.native_login is only allowed with auth.method custom (got %q)", a.Method)
	}
	if b, ok := a.SSO.(bool); !ok || b {
		return fmt.Errorf("auth.native_login requires auth.sso: false")
	}
	if !nl.Supported {
		return fmt.Errorf("auth.native_login.supported must be true (omit native_login otherwise)")
	}
	if HasControlChars(nl.Note) {
		return fmt.Errorf("auth.native_login.note contains control characters")
	}
	return nil
}

// ValidateAdminPath checks a path prefix from auth.admin_paths and returns it
// normalised (trailing "/" removed, except for "/" itself).
//
// group-gate matches prefixes against a normalised request path (decoded
// once, "//" collapsed, dot-segments resolved), so a prefix that is not
// itself in that normal form could never match — and silently leaving an
// admin area unprotected is exactly what this guards against.
func ValidateAdminPath(p string) (string, error) {
	if p == "" || p[0] != '/' {
		return "", fmt.Errorf("path %q must start with /", p)
	}
	if len(p) > 256 {
		return "", fmt.Errorf("path %q is too long", p)
	}
	if HasControlChars(p) || strings.ContainsAny(p, " \t?#%\\") {
		return "", fmt.Errorf("path %q may not contain whitespace, control characters, ?, #, %% or \\", p)
	}
	if strings.Contains(p, "//") {
		return "", fmt.Errorf("path %q may not contain //", p)
	}
	for _, seg := range strings.Split(p, "/") {
		if seg == "." || seg == ".." {
			return "", fmt.Errorf("path %q may not contain . or .. segments", p)
		}
	}
	if strings.Contains(p, "..") {
		return "", fmt.Errorf("path %q may not contain ..", p)
	}
	if len(p) > 1 {
		p = strings.TrimRight(p, "/")
	}
	return p, nil
}

// ValidatePathSetting checks a host path destined for a "<host>:<container>"
// volume entry in the override YAML.
func ValidatePathSetting(v string) error {
	// ":" would be parsed by compose as host:container[:mode].
	if HasControlChars(v) || strings.Contains(v, ":") {
		return fmt.Errorf("path %q may not contain ':' or control characters", v)
	}
	return nil
}
