package hub

import (
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/portcullis/hub/internal/fsutil"
	"github.com/portcullis/hub/internal/templates"
)

// Credentialed template sources (private repositories). A source URL may
// carry an https:// credential (https://user:token@host/repo or
// https://token@host/repo). The credential never reaches git's argv, the
// clone's .git/config, state.yaml, the API, a log, the audit or an error:
// AddSource splits it off the URL (splitSourceURL), keeps only the URL
// without it, and stores the credential in a 0600 file in the Hub's data
// directory (<data>/source-credentials/<name>.json, directory 0700).
// git gets it through a credential helper (Hub.sourceGitEnv), scoped to
// the source's scheme and host, that reads a per-command copy of it.
// http:// URLs (the credential would cross the network in clear) and
// ssh:// URLs with a password (use an SSH key) are refused, as is any
// URL with a query or fragment (either may carry a token git would put
// on the wire and in .git/config). Every refusal is fixed text: it never
// echoes the URL.

// sourceCredDir is the credentials' directory under DataDir.
const sourceCredDir = "source-credentials"

// The fixed refusals (they never echo the value).
var (
	errSourceURLInvalid     = errors.New("invalid source URL (https://, http://, ssh:// or user@host:path)")
	errSourceURLQuery       = errors.New("source URL must not carry a query or fragment")
	errSourceURLHTTPUser    = errors.New("an http:// source URL must not carry user information (use https:// for a private repository)")
	errSourceURLSSHPass     = errors.New("an ssh:// source URL must not carry a password (use an SSH key)")
	errSourceURLUserCtl     = errors.New("source URL user information must not contain control characters")
	errSourceCredUnusable   = errors.New("the source's stored credential can't be read")
	errSourceCredNotStored  = errors.New("the source's credential could not be stored")
	errSourceCredNotCleared = errors.New("the source's earlier stored credential could not be removed")
	errSourceURLUserUTF8    = errors.New("source URL user information must be valid UTF-8")
)

// sourceCredential is a source's https credential (the URL's user info).
type sourceCredential struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

// splitSourceURL returns raw without its credential, and the credential
// (nil = none). raw passed ValidSourceURL. scp-style user@host:path names
// a login user (no secret) and is kept as it is; so is an ssh:// user.
func splitSourceURL(raw string) (string, *sourceCredential, error) {
	if !strings.Contains(raw, "://") {
		return raw, nil, nil
	}
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" || u.Opaque != "" {
		return "", nil, errSourceURLInvalid
	}
	if u.RawQuery != "" || u.ForceQuery || u.Fragment != "" || strings.ContainsAny(raw, "?#") {
		return "", nil, errSourceURLQuery
	}
	if u.User == nil {
		return raw, nil, nil
	}
	switch u.Scheme {
	case "ssh":
		if _, pw := u.User.Password(); pw {
			return "", nil, errSourceURLSSHPass
		}
		return raw, nil, nil
	case "http":
		return "", nil, errSourceURLHTTPUser
	case "https":
	default:
		return "", nil, errSourceURLInvalid
	}
	pass, _ := u.User.Password()
	c := &sourceCredential{Username: u.User.Username(), Password: pass}
	if hasControl(c.Username) || hasControl(c.Password) {
		return "", nil, errSourceURLUserCtl
	}
	if !utf8.ValidString(c.Username) || !utf8.ValidString(c.Password) {
		return "", nil, errSourceURLUserUTF8
	}
	clean := *u
	clean.User = nil
	return clean.String(), c, nil
}

func hasControl(s string) bool {
	for _, r := range s {
		if r < 0x20 || r == 0x7f {
			return true
		}
	}
	return false
}

// RedactSourceURL is a source URL fit for the Hub log (the first-run
// clone's log line): a URL as scheme://[ssh-user@]host/path (an http(s)
// user info, any password, query and fragment dropped), an scp-style one
// as it is, and anything else "(invalid URL)". GET /api/sources uses
// CleanSourceURL instead.
func RedactSourceURL(raw string) string {
	if !strings.Contains(raw, "://") {
		if scpRe.MatchString(raw) {
			return raw
		}
		return "(invalid URL)"
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme == "" || u.Host == "" {
		return "(invalid URL)"
	}
	clean := url.URL{Scheme: u.Scheme, Host: u.Host, Path: u.Path}
	if u.Scheme == "ssh" && u.User != nil {
		clean.User = url.User(u.User.Username())
	}
	return clean.String()
}

// userinfoRe is a URL's user info in text.
var userinfoRe = regexp.MustCompile(`://[^/\s@]+@`)

// scpRe is an scp-style source (sourceURLRe's third form).
var scpRe = regexp.MustCompile(`^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:[^\s]+$`)

func (h *Hub) sourceCredPath(name string) string {
	return filepath.Join(h.cfg.DataDir, sourceCredDir, name+".json")
}

// saveSourceCred stores name's credential (0600, directory 0700).
func (h *Hub) saveSourceCred(name string, c *sourceCredential) error {
	dir := filepath.Join(h.cfg.DataDir, sourceCredDir)
	if err := fsutil.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	if err := fsutil.Chmod(dir, 0o700); err != nil {
		return err
	}
	b, err := json.Marshal(c)
	if err != nil {
		return err
	}
	return fsutil.WriteFileAtomic(h.sourceCredPath(name), b, 0o600)
}

// loadSourceCred is name's stored credential (nil, nil = none).
func (h *Hub) loadSourceCred(name string) (*sourceCredential, error) {
	b, err := os.ReadFile(h.sourceCredPath(name))
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, errSourceCredUnusable
	}
	var c sourceCredential
	if json.Unmarshal(b, &c) != nil || hasControl(c.Username) || hasControl(c.Password) {
		return nil, errSourceCredUnusable
	}
	return &c, nil
}

// hasSourceCred reports whether name has a stored credential file (a
// file that can't be read counts: it was stored for a credential).
func (h *Hub) hasSourceCred(name string) bool {
	if !templates.ValidID(name) {
		return false
	}
	_, err := os.Lstat(h.sourceCredPath(name))
	return !errors.Is(err, os.ErrNotExist)
}

// removeSourceCred drops name's stored credential (none is fine).
func (h *Hub) removeSourceCred(name string) error {
	err := fsutil.Remove(h.sourceCredPath(name))
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}

// gitCredFileEnv names the credential helper's file (its path only: the
// credential itself is never in git's argv or environment, nor in any
// process's they start).
const gitCredFileEnv = "PORTCULLIS_SOURCE_CRED_FILE"

// gitCredHelper answers git's "get" with the file's credential (cat
// reads it: no value is ever expanded onto a command line); "store" and
// "erase" do nothing (the Hub owns the stored file).
const gitCredHelper = `!f() { test "$1" = get || return 0; cat "$` + gitCredFileEnv + `"; }; f`

// gitCredTempPrefix prefixes the per-command directories under
// sourceCredDir that hold the helper's file.
const gitCredTempPrefix = ".git-"

// errSourceCredNotHanded: the helper's file couldn't be written.
var errSourceCredNotHanded = errors.New("the source's credential could not be handed to git")

// sourceGitEnv is the environment that hands c to one git command for
// cleanURL's scheme and host — inherited helpers reset, ours scoped to
// that origin (a redirect elsewhere gets nothing) — and done, which
// removes the helper's file; call it once the command ended. The file
// is <data>/source-credentials/.git-<random>/credential (0600, directory
// 0700), next to the stored credential it copies. No env and a no-op
// done when c is nil. err is fixed text.
func (h *Hub) sourceGitEnv(cleanURL string, c *sourceCredential) (env []string, done func(), err error) {
	done = func() {}
	if c == nil {
		return nil, done, nil
	}
	u, perr := url.Parse(cleanURL)
	if perr != nil || u.Host == "" {
		return nil, done, errSourceURLInvalid
	}
	origin := u.Scheme + "://" + u.Host
	base := filepath.Join(h.cfg.DataDir, sourceCredDir)
	if err := fsutil.MkdirAll(base, 0o700); err != nil {
		log.Printf("sources: credential directory: %v", err)
		return nil, done, errSourceCredNotHanded
	}
	if err := fsutil.Chmod(base, 0o700); err != nil {
		log.Printf("sources: credential directory: %v", err)
		return nil, done, errSourceCredNotHanded
	}
	h.sweepGitCredDirs(base, 2*gitTimeout)
	dir, err := fsutil.MkdirTemp(base, gitCredTempPrefix+"*")
	if err != nil {
		log.Printf("sources: credential helper directory: %v", err)
		return nil, done, errSourceCredNotHanded
	}
	done = func() {
		if err := fsutil.RemoveAll(dir); err != nil {
			log.Printf("sources: removing the credential helper directory: %v", err)
		}
	}
	file := filepath.Join(dir, "credential")
	// Username and password hold no control characters (splitSourceURL,
	// loadSourceCred): no line of git's credential protocol can be added.
	if err := fsutil.WriteFile(file, []byte("username="+c.Username+"\npassword="+c.Password+"\n"), 0o600); err != nil {
		done()
		log.Printf("sources: credential helper file: %v", err)
		return nil, func() {}, errSourceCredNotHanded
	}
	// After any GIT_CONFIG_* the Hub's environment holds (ours last: the
	// reset still wins).
	n, _ := strconv.Atoi(os.Getenv("GIT_CONFIG_COUNT"))
	if n < 0 {
		n = 0
	}
	return []string{
		"GIT_CONFIG_COUNT=" + strconv.Itoa(n+2),
		fmt.Sprintf("GIT_CONFIG_KEY_%d=credential.helper", n), fmt.Sprintf("GIT_CONFIG_VALUE_%d=", n),
		fmt.Sprintf("GIT_CONFIG_KEY_%d=credential.%s.helper", n+1, origin), fmt.Sprintf("GIT_CONFIG_VALUE_%d=%s", n+1, gitCredHelper),
		gitCredFileEnv + "=" + file,
	}, done, nil
}

// sweepGitCredDirs removes helper directories a crash or a stand-by left
// behind: those older than age (before any git command, at Init: 0, all
// of them; otherwise longer than any git command can run).
func (h *Hub) sweepGitCredDirs(base string, age time.Duration) {
	ents, err := os.ReadDir(base)
	if err != nil {
		return
	}
	for _, e := range ents {
		if !e.IsDir() || !strings.HasPrefix(e.Name(), gitCredTempPrefix) {
			continue
		}
		if fi, err := e.Info(); err == nil && time.Since(fi.ModTime()) >= age {
			fsutil.RemoveAll(filepath.Join(base, e.Name()))
		}
	}
}

// scrubSourceCred is git's output with c's values masked (git doesn't
// print them; belt and braces for a log line). Usernames shorter than
// 4 characters are login names, not tokens.
func scrubSourceCred(out string, c *sourceCredential) string {
	// Any URL user info (a source cloned before credentials were split
	// off has its URL in .git/config).
	out = userinfoRe.ReplaceAllString(out, "://***@")
	if c == nil {
		return out
	}
	for _, v := range []string{c.Password, c.Username, url.UserPassword(c.Username, c.Password).String(), url.PathEscape(c.Password)} {
		if len(v) >= 4 {
			out = strings.ReplaceAll(out, v, "***")
		}
	}
	return out
}
