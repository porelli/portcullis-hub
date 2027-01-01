// Command hub is the Portcullis Hub: a web UI that manages per-app docker
// compose projects for the Portcullis auth gateway.
package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/portcullis/hub/internal/runtime"
	dockerrt "github.com/portcullis/hub/internal/runtime/docker"

	"github.com/portcullis/hub/internal/cliapi"
	"github.com/portcullis/hub/internal/compose"
	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/docker"
	"github.com/portcullis/hub/internal/domains"
	"github.com/portcullis/hub/internal/e2etest"
	"github.com/portcullis/hub/internal/fidomds"
	"github.com/portcullis/hub/internal/folderfix"
	"github.com/portcullis/hub/internal/freshauth"
	"github.com/portcullis/hub/internal/fsutil"
	"github.com/portcullis/hub/internal/httpapi"
	"github.com/portcullis/hub/internal/hub"
	"github.com/portcullis/hub/internal/invite"
	"github.com/portcullis/hub/internal/keycloak"
	"github.com/portcullis/hub/internal/leader"
	"github.com/portcullis/hub/internal/lldap"
	"github.com/portcullis/hub/internal/mcpdocs"
	"github.com/portcullis/hub/internal/signinreset"
	"github.com/portcullis/hub/internal/state"
	"github.com/portcullis/hub/internal/usage"
)

func env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

// openDirectoryStore returns the store of directory.yaml under dataDir
// after loading it once: a corrupt file (or an unknown version) is an
// error, so the Hub refuses to start rather than run without its rules,
// exceptions, expiries and permissions. A missing file is fine (empty).
func openDirectoryStore(dataDir string) (*directory.Store, error) {
	st := &directory.Store{Path: filepath.Join(dataDir, "directory.yaml")}
	if _, err := st.Load(); err != nil {
		return nil, fmt.Errorf("directory.yaml is unreadable (fix or restore it; the Hub won't run without its rules and expiries): %w", err)
	}
	return st, nil
}

// fixerImageFromEnv is HUB_FIXER_IMAGE, honoured only with HUB_DEV=1 (contract
// §6, ruling 37): the shared-folder fixer runs as root with file
// capabilities, so outside development an env-selected image is refused
// (the Hub then uses its own image ID). New checks it is pinned by digest.
func fixerImageFromEnv(getenv func(string) string) (string, error) {
	v := getenv("HUB_FIXER_IMAGE")
	if v == "" {
		return "", nil
	}
	if getenv("HUB_DEV") != "1" {
		return "", fmt.Errorf("HUB_FIXER_IMAGE is for development only: set HUB_DEV=1 or unset it")
	}
	return v, nil
}

// runtimeFromEnv is HUB_CONTAINER_RUNTIME (contract §6; core's compose and
// chart set it from CONTAINER_RUNTIME): docker, podman or kubernetes,
// required — unset, empty or anything else refuses the start. There is
// no default.
func runtimeFromEnv(getenv func(string) string) (runtime.Kind, error) {
	if v := getenv("HUB_CONTAINER_RUNTIME"); v == string(runtime.KindKubernetes) {
		return runtime.KindKubernetes, nil
	}
	rt, err := docker.ParseRuntime(getenv("HUB_CONTAINER_RUNTIME"))
	if err != nil {
		return "", fmt.Errorf("HUB_CONTAINER_RUNTIME: %v (core's compose sets it from CONTAINER_RUNTIME in .env)", err)
	}
	return rt, nil
}

// engineStartWait bounds how long the start waits for the runtime guard
// before Init (the socket proxy is healthy before the Hub starts, so the
// first check normally answers): past it Init goes on and the engine's
// start-time work waits on the guard (Hub.Init).
const engineStartWait = 30 * time.Second

// signInMDSFromEnv is HUB_FIDO_MDS_URL (default the FIDO Alliance MDS3
// endpoint; an http(s) URL, or "off" = no fetching, contract §8.1) and
// HUB_SIGNIN_EXTRA_AUTHENTICATORS, a file of extra passkey trust-list
// entries for CI's virtual authenticator: honoured only with HUB_DEV=1,
// else the Hub refuses to start (it would let any model count as a
// security key).
func signInMDSFromEnv(getenv func(string) string) (mdsURL, extra string, err error) {
	mdsURL = getenv("HUB_FIDO_MDS_URL")
	switch mdsURL {
	case "":
		mdsURL = fidomds.DefaultURL
	case "off":
		mdsURL = "" // no fetching: RunMDS logs it once
	}
	if u, perr := url.Parse(mdsURL); mdsURL != "" && (perr != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "") {
		return "", "", fmt.Errorf("HUB_FIDO_MDS_URL must be an http(s) URL, got %q", mdsURL)
	}
	extra = getenv("HUB_SIGNIN_EXTRA_AUTHENTICATORS")
	if extra != "" && getenv("HUB_DEV") != "1" {
		return "", "", fmt.Errorf("HUB_SIGNIN_EXTRA_AUTHENTICATORS is for development only: set HUB_DEV=1 or unset it")
	}
	return mdsURL, extra, nil
}

// impersonationMaxMinutesFromEnv is HUB_IMPERSONATION_MAX_MINUTES (D36).
func impersonationMaxMinutesFromEnv(getenv func(string) string) (int, error) {
	return hub.ParseImpersonationMaxMinutes(getenv("HUB_IMPERSONATION_MAX_MINUTES"))
}

// vaultDurationRe is core's duration grammar for CLIENT_CERT_TTL (a bare
// number means seconds).
var vaultDurationRe = regexp.MustCompile(`^[0-9]+[smhd]?$`)

// parseVaultDuration parses core's CLIENT_CERT_TTL grammar
// `^[0-9]+[smhd]?$` (a bare number is seconds).
func parseVaultDuration(s string) (time.Duration, error) {
	if !vaultDurationRe.MatchString(s) {
		return 0, fmt.Errorf("%q is not a number with an optional s, m, h or d", s)
	}
	unit := time.Second
	switch s[len(s)-1] {
	case 's':
		s = s[:len(s)-1]
	case 'm':
		unit, s = time.Minute, s[:len(s)-1]
	case 'h':
		unit, s = time.Hour, s[:len(s)-1]
	case 'd':
		unit, s = 24*time.Hour, s[:len(s)-1]
	}
	n, err := strconv.ParseInt(s, 10, 64)
	if err != nil || n > int64(1<<62)/int64(unit) {
		return 0, fmt.Errorf("%q is too large", s)
	}
	return time.Duration(n) * unit, nil
}

// clientCertTTLFromEnv is HUB_CLIENT_CERT_TTL (core: ${CLIENT_CERT_TTL:-720h},
// the browser-cert role's max_ttl), the ceiling of browser certificate
// lifetimes in whole days (contract §8.1 "Limits"): unset, unparsable or
// under one day refuses the start.
func clientCertTTLFromEnv(getenv func(string) string) (time.Duration, error) {
	v := getenv("HUB_CLIENT_CERT_TTL")
	if v == "" {
		return 0, errors.New("HUB_CLIENT_CERT_TTL is not set (core sets it from CLIENT_CERT_TTL)")
	}
	d, err := parseVaultDuration(v)
	if err != nil {
		return 0, fmt.Errorf("HUB_CLIENT_CERT_TTL: %v", err)
	}
	if d < 24*time.Hour {
		return 0, fmt.Errorf("HUB_CLIENT_CERT_TTL is %s: browser certificates need at least one day", v)
	}
	return d, nil
}

// freshAuthSetup is the fresh-auth wiring (contract §8): the issuer and
// authorize endpoint are public (HUB_KEYCLOAK_PUBLIC_URL, default
// https://auth.<domain>: Keycloak runs with that --hostname, so it is the
// tokens' iss), the code exchange and keys go to Keycloak internally
// (KEYCLOAK_URL). The popup lands on the listener that started it:
// https://people.<domain>/ (My apps, people confirmations) or
// https://hub.<domain>/ (admin confirmations, G11): one verifier each.
type freshAuthSetup struct {
	Issuer, TokenURL, JWKSURL, AuthorizeURL, RedirectURI, WebOrigin string
	// AccountURL: the account console's signing-in page (the Sign-in
	// page's "+ Add" for passkeys and security keys).
	AccountURL                   string
	HubRedirectURI, HubWebOrigin string
	// VPNRedirectURI: the VPN page's (https://people.<d>/vpn/, contract
	// §8 per-host model: people → {/signin, /vpn/}, hub → {/}).
	VPNRedirectURI string
}

func freshAuthFromEnv(getenv func(string) string, domain, keycloakURL string) (freshAuthSetup, error) {
	pub := getenv("HUB_KEYCLOAK_PUBLIC_URL")
	if pub == "" {
		pub = "https://auth." + domain
	}
	u, err := url.Parse(pub)
	if err != nil || u.Scheme != "https" || u.Host == "" || u.User != nil || (u.Path != "" && u.Path != "/") || u.RawQuery != "" || u.Fragment != "" {
		return freshAuthSetup{}, fmt.Errorf("HUB_KEYCLOAK_PUBLIC_URL must be https://<host> (Keycloak's public URL), got %q", pub)
	}
	public := "https://" + u.Host + "/realms/" + keycloak.Realm
	internal := strings.TrimRight(keycloakURL, "/") + "/realms/" + keycloak.Realm + "/protocol/openid-connect"
	return freshAuthSetup{
		Issuer:         public,
		TokenURL:       internal + "/token",
		JWKSURL:        internal + "/certs",
		AuthorizeURL:   public + "/protocol/openid-connect/auth",
		AccountURL:     public + "/account/account-security/signing-in",
		RedirectURI:    "https://people." + domain + "/signin",
		WebOrigin:      "https://people." + domain,
		HubRedirectURI: "https://hub." + domain + "/",
		HubWebOrigin:   "https://hub." + domain,
		VPNRedirectURI: "https://people." + domain + "/vpn/",
	}, nil
}

// redirectURIs are the fresh-auth client's redirect URIs and webOrigins
// its web origins, one per host (contract §8 per-host model).
func (fa freshAuthSetup) redirectURIs() []string {
	return []string{fa.RedirectURI, fa.VPNRedirectURI, fa.HubRedirectURI}
}

func (fa freshAuthSetup) webOrigins() []string { return []string{fa.WebOrigin, fa.HubWebOrigin} }

// verifierConfigs is each listener's fresh-auth verifier config: the
// people listener's redirect URI is https://people.<d>/signin (the Sign-in
// page, whose head runs the popup callback), the Hub listener's
// https://hub.<d>/ (contract §8).
func (fa freshAuthSetup) verifierConfigs(httpc *http.Client, accepted func() []string) map[string]freshauth.Config {
	out := map[string]freshauth.Config{}
	for listener, redirect := range map[string]string{hub.ListenerPeople: fa.RedirectURI, hub.ListenerHub: fa.HubRedirectURI, hub.ListenerPeopleVPN: fa.VPNRedirectURI} {
		out[listener] = freshauth.Config{
			Issuer: fa.Issuer, TokenURL: fa.TokenURL, JWKSURL: fa.JWKSURL,
			AuthorizeURL: fa.AuthorizeURL, RedirectURI: redirect,
			// The token endpoint never redirects; a redirect is refused.
			HTTP: httpc,
			// pc_fresh must be a method switched on now (§8.1); the
			// governing template is the Hub's check (§8).
			Accepted: accepted,
		}
	}
	return out
}

// cliVerifierConfig is the CLI verifier's config (hub's VerifierCLI,
// contract §18.2): client portcullis-cli, redirect URIs exactly the three
// loopback URLs, the same realm and switched-on methods.
func (fa freshAuthSetup) cliVerifierConfig(httpc *http.Client, accepted func() []string) freshauth.Config {
	return freshauth.Config{
		Issuer: fa.Issuer, TokenURL: fa.TokenURL, JWKSURL: fa.JWKSURL,
		AuthorizeURL: fa.AuthorizeURL, ClientID: keycloak.CLIClientID,
		RedirectURIs: cliapi.RedirectURIs(), HTTP: httpc, Accepted: accepted,
	}
}

func main() {
	// `hub folderfix …`: the shared-folder fixer, run by the Hub in a helper
	// container (contract §6). First, before any Hub configuration is read.
	// `hub helper|volcopy|seed|rev …` (Kubernetes helper pods and init
	// containers, contract §6): before any env is read, like folderfix.
	if isHelperCommand(os.Args) {
		os.Exit(helperMain(os.Args[1:], os.Stdin, os.Stdout, os.Stderr))
	}
	if len(os.Args) > 1 && os.Args[1] == "folderfix" {
		os.Exit(folderfix.Main(os.Args[2:], os.Stdout, os.Stderr))
	}
	// `hub vpn …`: the host control socket's clients (contract §16), run
	// inside the Hub container by `./portcullis vpn …`. Before any Hub
	// configuration is read.
	if len(os.Args) > 1 && os.Args[1] == "vpn" {
		os.Exit(vpnMain(os.Args[2:], os.Stdin, os.Stdout, os.Stderr, hostSocket))
	}
	// `hub mail <command>` (contract §19.10: provider, install, unwire,
	// op, status, dns-main, tls, test, backup, restore, action, drain,
	// domains): `./portcullis mail …`'s clients.
	if len(os.Args) > 1 && os.Args[1] == "mail" {
		os.Exit(mailMain(os.Args[2:], os.Stdin, os.Stdout, os.Stderr, hostSocket))
	}
	// `hub servers …` (contract §20.1): `./portcullis node …`'s clients.
	if len(os.Args) > 1 && os.Args[1] == "servers" {
		os.Exit(serversMain(os.Args[2:], os.Stdin, os.Stdout, os.Stderr, hostSocket))
	}
	// `hub ha checklist` (contract §20.1): `./portcullis ha status|enable`.
	if len(os.Args) > 1 && os.Args[1] == "ha" {
		os.Exit(haMain(os.Args[2:], os.Stdout, os.Stderr, hostSocket))
	}
	// `hub hostcare …` (contract §21.16): `./portcullis host …` on the
	// Kubernetes install host.
	if len(os.Args) > 1 && os.Args[1] == "hostcare" {
		os.Exit(hostCareMain(os.Args[2:], os.Stdin, os.Stdout, os.Stderr, hostSocket))
	}
	// `hub db core-postgres …` (contract §13.19): `./portcullis db …`.
	if len(os.Args) > 1 && os.Args[1] == "db" {
		os.Exit(dbMain(os.Args[2:], os.Stdout, os.Stderr, hostSocket))
	}
	// `hub ssh status` (contract §18): `./portcullis status`'s SSH block.
	if len(os.Args) > 1 && os.Args[1] == "ssh" {
		os.Exit(sshMain(os.Args[2:], os.Stdout, os.Stderr, hostSocket))
	}
	// `hub signin reset-core`: the CLI's lockout recovery (contract §8.1),
	// run against the data directory while the Hub is stopped. Before the
	// Hub's configuration is read: only the data directory is needed.
	if len(os.Args) > 1 && os.Args[1] == "signin" {
		os.Exit(signinreset.Main(os.Args[2:], env("HUB_DATA_DIR", filepath.Join(env("PROJECT_DIR", "/project"), ".hub")), os.Stdout))
	}
	// SIGHUP = sync the template sources. Registered first: a SIGHUP that
	// arrives during start-up waits (Go's default would end the process).
	hup := make(chan os.Signal, 1)
	signal.Notify(hup, syscall.SIGHUP)

	secret := os.Getenv("HUB_PROXY_SECRET")
	if err := httpapi.CheckSecret(secret); err != nil {
		log.Fatalf("refusing to start: %v", err)
	}
	// The CLI listener's own proxy secret (contract §18.3, plan C7):
	// required, and never the Hub's other secret. Never logged.
	cliSecret := os.Getenv("HUB_CLI_PROXY_SECRET")
	if err := httpapi.CheckCLISecret(cliSecret); err != nil {
		log.Fatalf("refusing to start: %v", err)
	}
	if cliSecret == secret {
		log.Fatalf("refusing to start: HUB_CLI_PROXY_SECRET must differ from HUB_PROXY_SECRET")
	}

	// The MCP listener's secret (contract §15.7): read once, here. A
	// missing file = no listener and AI support off; a short or
	// unreadable one refuses the start. Never logged.
	mcp, err := mcpListenerFromEnv(os.Getenv)
	if err != nil {
		log.Fatalf("refusing to start: %v", err)
	}

	projectDir := env("PROJECT_DIR", "/project")
	cfg := hub.Config{
		ProjectDir:          projectDir,
		ProjectHostDir:      env("PROJECT_HOST_DIR", projectDir),
		DataDir:             env("HUB_DATA_DIR", filepath.Join(projectDir, ".hub")),
		CoreTextfileDir:     os.Getenv("HUB_CORE_TEXTFILE_DIR"),
		Domain:              env("PORTCULLIS_DOMAIN", "portcullis.local"),
		DefaultTemplatesURL: os.Getenv("DEFAULT_TEMPLATES_URL"),
		TimeZone:            os.Getenv("TZ"),
		OverrideBindRoots:   os.Getenv("HUB_OVERRIDE_BIND_ROOTS"),
		// Settings data files (contract §13.7): default
		// <PROJECT_DIR>/appfiles (core mounts ./appfiles there), bind-mounted
		// from <PROJECT_HOST_DIR>/appfiles. HUB_APPFILES_DIR moves them and
		// needs HUB_APPFILES_HOST_DIR (the daemon's path): one without the
		// other refuses to start.
		AppFilesDir:     os.Getenv("HUB_APPFILES_DIR"),
		AppFilesHostDir: os.Getenv("HUB_APPFILES_HOST_DIR"),
		// Template sources are fast-forwarded at every start (fail-safe:
		// a failed pull keeps the previous checkout); "false" turns it off.
		SyncSourcesAtStart: os.Getenv("HUB_SYNC_SOURCES_AT_START") != "false",
		// Per-person password hashes (contract §6, §13.16): core's
		// hub_secrets volume at /secrets. Checked in New (owner = the
		// Hub's uid, 0700); unusable = those apps refuse to start.
		SecretsDir:    env("HUB_SECRETS_DIR", "/secrets"),
		SecretsVolume: env("HUB_SECRETS_VOLUME", hub.DefaultSecretsVolume),
		// The mail slot (contract §19.1): "" = http://mail-api:<api.port>.
		MailAPIURL:  os.Getenv("HUB_MAIL_API_URL"),
		MailSlotDir: env("HUB_MAIL_SLOT_DIR", "/mail-slot"),
		// Ruling R-POD2: the wired provider's gate files, the whole
		// volume mounted into it (never a hub_secrets subpath).
		MailProviderSlotDir: env("HUB_MAIL_PROVIDER_SLOT_DIR", "/mail-provider-slot"),
		// The gate's age recipient (contract §15.4): readable = the core
		// has an mcp-gate (Settings → AI gate_present).
		MCPGateRecipientFile: env("HUB_MCP_GATE_RECIPIENT_FILE", "/run/portcullis/mcp-gate/age.pub"),
		MCPListener:          mcp.on,
		MCPGateDataDir:       env("HUB_MCP_GATE_DATA_DIR", "/mcp-gate-data"),
		// group-gate's opened log (contract §8.2): <dir>/opened, read for
		// the sign-in history and pruned to history_days.
		GroupGateDataDir: env("HUB_GROUP_GATE_DATA_DIR", "/group-gate-data"),
		// wg's status.json (contract §16; core mounts wg_data read-only).
		VPNStatusFile: env("HUB_VPN_STATUS_FILE", hub.DefaultVPNStatusFile),
		// vpn.json goes to the vpn_doc volume (never hub_data), group
		// shared only with wg and group-gate (contract §4, §16).
		VPNDocDir: env("HUB_VPN_DOC_DIR", hub.DefaultVPNDocDir),
		// The break-glass SSH record core writes (contract §18.13).
		SSHBreakglassFile: env("HUB_SSH_BREAKGLASS_FILE", "/run/portcullis/ssh/breakglass.jsonl"),
		// Host care's files (contract §21.1): core mounts the input directory
		// only while host care is on.
		HostCareDir:        env("HUB_HOSTCARE_DIR", filepath.Join(projectDir, "hostcare-data", "hub")),
		HostCareStatusFile: env("HUB_HOSTCARE_STATUS_FILE", filepath.Join(projectDir, "hostcare-data", "host", "status.json")),
	}
	if cfg.VPNDocGID, err = vpnDocGIDFromEnv(os.Getenv); err != nil {
		log.Fatalf("refusing to start: %v", err)
	}
	// Servers (contract §17): link.json on the link_doc volume; off
	// while the directory doesn't exist.
	if cfg.LinkDocDir, cfg.LinkDocGID, cfg.LinkProxy, cfg.RelayImage, err = linkFromEnv(os.Getenv, dirExists, cfg.VPNDocGID); err != nil {
		log.Fatalf("refusing to start: %v", err)
	}
	fixerImage, err := fixerImageFromEnv(os.Getenv)
	if err != nil {
		log.Fatalf("refusing to start: %v", err)
	}
	// Core's e2e clock hook: an e2etest build only; set on any other
	// binary, the Hub refuses to start.
	if cfg.ClockOffset, err = e2etest.ClockOffset(os.Getenv); err != nil {
		log.Fatalf("refusing to start: %v", err)
	}
	if e2etest.Enabled {
		log.Printf("%s: core e2e hooks are on (clock offset file: %v)", e2etest.Marker(), cfg.ClockOffset != nil)
	}
	cfg.FixerImage = fixerImage
	cfg.Dev = os.Getenv("HUB_DEV") == "1"
	cfg.FIDOMDSURL, cfg.ExtraAuthenticators, err = signInMDSFromEnv(os.Getenv)
	if err != nil {
		log.Fatalf("refusing to start: %v", err)
	}
	if cfg.ClientCertTTL, err = clientCertTTLFromEnv(os.Getenv); err != nil {
		log.Fatalf("refusing to start: %v", err)
	}
	// HUB_CERT_EXPIRY_WARN_DAYS (core: ${CERT_EXPIRY_WARN_DAYS:-7}): core's
	// grammar, anything else 7; never a reason to refuse the start.
	cfg.CertExpiryWarnDays = hub.ParseCertExpiryWarnDays(os.Getenv("HUB_CERT_EXPIRY_WARN_DAYS"))
	// HUB_IMPERSONATION_MAX_MINUTES (core: ${IMPERSONATION_MAX_MINUTES:-30}):
	// an integer 1–30, unset 30, anything else refuses the start.
	if cfg.ImpersonationMaxMinutes, err = impersonationMaxMinutesFromEnv(os.Getenv); err != nil {
		log.Fatalf("refusing to start: %v", err)
	}
	if v := os.Getenv("HUB_RECONCILE_INTERVAL"); v != "" {
		d, err := time.ParseDuration(v)
		if err != nil || d < 5*time.Second {
			log.Fatalf("HUB_RECONCILE_INTERVAL must be a duration >= 5s, got %q", v)
		}
		cfg.ReconcileInterval = d
	}

	// The engine runtime guard (contract §6): nothing reaches the engine
	// (but its version checks) and no compose command runs until the
	// engine's /version agrees with HUB_CONTAINER_RUNTIME; a contradiction
	// is permanent (503 until a restart).
	kind, err := runtimeFromEnv(os.Getenv)
	if err != nil {
		log.Fatalf("refusing to start: %v", err)
	}
	cfg.Runtime = kind
	httpLogs, err := gateLogSourcesFromEnv(os.Getenv, kind)
	if err != nil {
		log.Fatalf("refusing to start: %v", err)
	}
	keycloakURL := env("KEYCLOAK_URL", "http://keycloak:8080")
	kc := keycloak.New(keycloakURL, os.Getenv("KEYCLOAK_ADMIN"), os.Getenv("KEYCLOAK_ADMIN_PASSWORD"))
	fa, err := freshAuthFromEnv(os.Getenv, cfg.Domain, keycloakURL)
	if err != nil {
		log.Fatalf("refusing to start: %v", err)
	}
	// The data directory's advisory lock, held while the Hub runs: `hub
	// signin reset-core` refuses to edit state.yaml under a running Hub
	// (and a second Hub on the same data refuses to start).
	if err := fsutil.MkdirAll(cfg.DataDir, 0755); err != nil {
		log.Fatalf("refusing to start: %v", err)
	}
	releaseLock, err := fsutil.TryLock(filepath.Join(cfg.DataDir, state.LockFile))
	if err != nil {
		log.Fatalf("refusing to start: the data directory is in use (another Hub, or signin reset-core running?): %v", err)
	}
	defer releaseLock()
	if kind == runtime.KindKubernetes {
		// Fail closed by construction (contract §20.5 start order: the
		// lock, then the gate): nothing writes until the fence leads.
		fsutil.SetWriteGate(func() error { return leader.ErrStandingBy })
	}
	guardCtx, stopGuard := context.WithCancel(context.Background())
	defer stopGuard()
	var rt runtime.Instances
	// The write fence (contract §20.5): Docker and Podman always lead.
	fence := leader.Always()
	if kind == runtime.KindKubernetes {
		// Kubernetes (contract §6 "On Kubernetes"): the in-cluster
		// ServiceAccount, the cluster guard (fail closed: every runtime
		// operation answers 503 until its four checks hold), the Lease.
		if rt, fence, err = kubeRuntime(guardCtx, &cfg, os.Getenv); err != nil {
			log.Fatalf("refusing to start: %v", err)
		}
		if cfg.NodeadmURL, err = nodeadmURLFromEnv(os.Getenv); err != nil {
			log.Fatalf("refusing to start: %v", err)
		}
		if httpLogs {
			if err := wireGateLogs(&cfg, rt, os.Getenv); err != nil {
				log.Fatalf("refusing to start: %v", err)
			}
		}
	} else {
		// The engine runtime guard (contract §6): nothing reaches the
		// engine (but its version checks) and no compose command runs
		// until the engine's /version agrees with HUB_CONTAINER_RUNTIME;
		// a contradiction is permanent (503 until a restart).
		guard := docker.NewGuard(kind)
		cfg.Guard = guard
		dockerHost := env("DOCKER_HOST", docker.DefaultHost)
		engine, err := docker.New(dockerHost, guard)
		if err != nil {
			log.Fatalf("refusing to start: %v", err)
		}
		cli := compose.NewCLI(dockerHost, guard)
		if v, err := cli.Version(context.Background()); err != nil {
			log.Fatalf("refusing to start: %v", err)
		} else if err := compose.CheckVersion(v); err != nil {
			log.Fatalf("refusing to start: %v", err)
		}
		// Verify the engine before Init (bounded), then keep retrying in
		// the background; an unverified or contradicting engine never
		// stops the start.
		go guard.Run(guardCtx, engine, 10*time.Second)
		select {
		case <-guard.Settled():
		case <-time.After(engineStartWait):
			log.Printf("engine: not verified after %s: starting anyway, engine operations answer 503 until it is", engineStartWait)
		}
		rt = dockerrt.New(cli, engine, dockerrt.Options{Kind: kind, Guard: guard, HelperImage: hub.HelperImage, CoreDir: cfg.ProjectHostDir})
	}
	// Start order (contract §20.5): the data directory's lock (above),
	// the write gate, waiting to lead, then hub.New and its start-time
	// sweeps.
	startFence(guardCtx, fence, func() {
		log.Printf("leader: lost the Lease: standing by (every write answers 503); exiting in %s so a restart re-reads the state", fence.LeaseDuration())
		time.Sleep(fence.LeaseDuration())
		os.Exit(1)
	})
	cfg.AccountURL = fa.AccountURL
	h, err := hub.New(cfg, rt, kc)
	if err != nil {
		log.Fatalf("refusing to start: %v", err)
	}

	// User & group management (contract §9). Credentials are files core
	// mounts read-only, never env vars; without them the Users page says so
	// and the rest of the Hub works as before.
	ll := lldap.New(
		env("LLDAP_HTTP_URL", "http://lldap:17170"),
		env("LLDAP_LDAP_URL", "ldap://lldap:3890"),
		env("LLDAP_BASE_DN", "dc=portcullis,dc=local"),
		env("HUB_LLDAP_CREDENTIALS_DIR", lldap.DefaultCredentialsDir),
	)
	if err := ll.Available(); err != nil {
		log.Printf("users & groups disabled: %v", err)
	}
	inviteURL, inviteSecret := env("HUB_INVITE_API_URL", invite.DefaultAPIURL), env("HUB_INVITE_SECRET_FILE", invite.DefaultSecretFile)
	invites := invite.New(inviteURL, inviteSecret)
	if err := invites.Available(); err != nil {
		log.Printf("invite links disabled (password fallback only): %v", err)
	}
	// Enrolled domains (contract §12): core's domains service, bearer secret
	// from a file. Without it the Domains section says why and instances
	// use main-domain hosts only; the known list keeps being published.
	dom := domains.New(env("HUB_DOMAINS_API_URL", domains.DefaultAPIURL), env("HUB_DOMAINS_SECRET_FILE", domains.DefaultSecretFile))
	if err := dom.Available(); err != nil {
		log.Printf("domains disabled: %v", err)
	}
	h.SetDomainsAPI(dom)
	dirStore, err := openDirectoryStore(cfg.DataDir)
	if err != nil {
		log.Fatalf("refusing to start: %v", err)
	}
	dir := &directory.Service{
		LLDAP:   ll,
		KC:      kc,
		Invites: invites,
		Audit:   &directory.AuditLog{Path: filepath.Join(cfg.DataDir, "audit.jsonl")},
		Apps:    h.DirectoryApps,
		Store:   dirStore,
		// Same administrator groups core's invite API refuses (§9.4),
		// re-read on use so a map edit needs no restart.
		AdminGroups: func() map[string]bool {
			return directory.ProtectedGroups(os.Getenv("INVITE_PROTECTED_GROUPS"),
				env("HUB_GATE_MAP_FILE", filepath.Join(projectDir, "group-gate", "group-gate-map.conf")))
		},
	}
	wireDirectoryHooks(dir, h)
	// Instance operations are audited in the same log (contract §11.7);
	// instance groups go through the same guardrails (§11.4 step 5).
	h.SetAudit(dir.Audit)
	h.SetGroups(dir)
	// Per-person and per-group settings read LLDAP membership through the
	// directory; a group deleted there purges the setting rows naming it
	// in every instance (contract §13.4).
	h.SetPeople(dir)
	// Per-person claims: Hub-owned hidden LLDAP attributes (contract
	// §13.6); credentials are read on every call, so missing ones make
	// the claim units say "Users & Groups not configured".
	// Its writes are LLDAP changes made outside the directory's own
	// mutations: they drop the directory's shared recent read (5 s).
	h.SetAttrStore(invalidatingAttrs{Client: ll, dir: dir})
	dir.GroupDeleted = h.PurgeGroupSettings
	// Passwords the Hub sets are recorded (only those count, contract
	// §8.1); password onboarding follows the password method's switch.
	dir.PasswordSet = h.RecordPassword
	dir.PasswordMethodOn = h.PasswordMethodOn
	dir.AuthenticatorMethodOn = h.AuthenticatorMethodOn
	// Who has which sign-in method: Keycloak's passkeys, enroll's
	// YubiKey certificates (§8.1 "Inventory", §9.4).
	h.SetSignInSources(hub.SignInSources{Passkeys: kc.SignInCredentials, Certificates: invites.Certificates, PasskeyLabel: kc.SetPasskeyLabel, AuthenticatorLabel: kc.SetAuthenticatorLabel,
		PersonPasskeys: kc.UserSignInCredentials})
	// The Sign-in page's own certificates (enroll, §9.4) and own
	// password (the directory, §5.1).
	h.SetCertActions(invites)
	// SSH access (contract §18): enroll's SSH endpoints, on the same
	// listener and bearer; and no username may equal a shared SSH account.
	h.SetSSHActions(invites)
	h.SetSSHKeycloak(kc)
	dir.SSHSharedAccount = h.SSHSharedAccount
	dir.SSHGroups = h.SSHGroupsForDirectory
	h.SetSSHDirectory(dir)
	// Node certificates (§17.5) through enroll's internal listener, the
	// invites' host and bearer: the Hub never holds a Vault token.
	if nodes, err := hub.NewEnrollNodes(inviteURL, inviteSecret); err != nil {
		log.Printf("servers: node certificates disabled: %v", err)
	} else {
		h.SetNodeSigner(nodes)
	}
	h.SetOwnPasswords(dir)
	h.SetEmailVerifier(dir)
	h.SetSignInHelp(dir)
	dir.UserDeleted = h.PersonDeleted
	// Mail (contract §19.5): an admin's removals from mail_users may
	// confirm a mass removal.
	dir.MemberRemoved = h.MailMemberRemoved
	// The policy file's expiring list and user-attributes.json come from
	// the directory (contract §4, §4.1); shared fields become Keycloak
	// attr_<field> claims (§9.6). Keycloak failures are logged and retried,
	// never blocking the policy write.
	h.SetDirectory(hub.DirectoryStateOf(dir), func(ctx context.Context) error {
		shared, err := dir.SharedFields()
		if err != nil {
			return err // never remove mappers because directory.yaml is unreadable
		}
		fields := make([]keycloak.AttrField, 0, len(shared))
		for _, f := range shared {
			fields = append(fields, keycloak.AttrField{Name: f.Name, Multi: f.Multi})
		}
		return kc.EnsureAttributeMappers(ctx, fields)
	})
	// Fresh auth (contract §8): one verifier per listener (file-share
	// passwords and people confirmations on people.<d>, admin
	// confirmations on hub.<d>), and their one Keycloak client, ensured in
	// the directory sync loop.
	faHTTP := &http.Client{Timeout: 10 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	for listener, cfg := range fa.verifierConfigs(faHTTP, h.FreshAuthAccepted) {
		h.SetFreshAuth(listener, freshauth.New(cfg))
	}
	// Per-instance AI support (contract §8): the mcp:* scopes.
	h.SetAIKeycloak(kc)
	h.SetImpersonationKeycloak(kc)
	// VPN providers' oidc_sub owners (contract §3.3).
	h.SetVPNKeycloak(kc)
	h.SetTOTPKeycloak(kc)
	// Keycloak-local accounts outside the directory (doctor, §14.5).
	h.SetKeycloakAccounts(kc)
	// The Live page's reads (contract §11.13).
	h.SetLiveKeycloak(kc)
	h.SetFreshAuthClient(func(ctx context.Context) error {
		return kc.EnsureFreshAuthClient(ctx, fa.redirectURIs(), fa.webOrigins())
	})
	// The CLI's loopback sign-in (contract §18.2): its own Hub-owned client
	// and verifier (the three 127.0.0.1 redirect URIs; the username comes
	// from the token), ensured in the same loop.
	h.SetCLIVerifier(freshauth.New(fa.cliVerifierConfig(faHTTP, h.FreshAuthAccepted)))
	h.SetCLIClient(kc.EnsureCLIClient)
	// Keycloak's events config (contract §8): the sign-in history's
	// source, kept history_days; re-asserted in the directory sync loop
	// and on every limits change.
	h.SetEventsConfig(kc.EnsureEventsConfig)
	// The sign-in history's sources (contract §8.2): Keycloak's login
	// events and the audit; the opened log is GroupGateDataDir's.
	h.SetHistorySources(hub.HistorySources{Events: kc.UserLoginEventsPage, Audit: dir.RecentMatching})
	// Impersonation (contract §8.2 Source 4, D44): the apps opened, run
	// once at the end (the opened log's act lines, Keycloak's LOGIN with
	// pc_act and IMPERSONATE with pc_imp); the history's entries from the
	// audit and the kept records (F22: never the live function).
	h.SetImpersonationApps(h.ImpersonationAppsFunc(kc))
	h.AddHistorySource(hub.HistoryImpersonation, h.ImpersonationHistorySource(dir.RecentMatchingScan))
	// Kubernetes: the cluster guard's checks before the Hub led could
	// only fail (its NetworkPolicy probe is a write the fence refuses):
	// check again right after the start-time republish, not a minute
	// later.
	if k, ok := rt.(interface{ KickGuard() }); ok {
		h.SetAfterStartPublish(k.KickGuard)
	}
	h.Init()

	srv := &httpapi.Server{
		Hub:        h,
		Directory:  dir,
		Audit:      dir.Audit,
		PortalName: os.Getenv("PORTAL_DISPLAY_NAME"),
		Secret:     secret,
		Leader:     fence,
		MCPSecret:  mcp.secret,
		CLI: httpapi.CLIOptions{Secret: cliSecret, Issuer: fa.Issuer, AuthorizeURL: fa.AuthorizeURL,
			MinCLI: os.Getenv("HUB_CLI_MIN_VERSION")},
		Docs: mcpdocs.Docs,
		// The Portcullis MCP redacts every result with these too (G40).
		RedactFiles:    []string{invites.SecretFile, dom.SecretFile, filepath.Join(ll.CredentialsDir, "password")},
		RedactLiterals: []string{os.Getenv("KEYCLOAK_ADMIN_PASSWORD")},
	}
	// Both listeners serve their Next export (ui/dist); a missing
	// index.html or csp.json refuses the start (Handler's error).
	handler, err := srv.Handler()
	if err != nil {
		log.Fatalf("ui: %v", err)
	}
	// people.<domain> (contract §5.1): the directory UI and API only, for
	// every signed-in user; same proxy secret and CSRF guard.
	peopleHandler, err := srv.PeopleHandler()
	if err != nil {
		log.Fatalf("people ui: %v", err)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	// The background loops (impersonation expiry, directory, domains,
	// VPN, servers, mail, backups, …) write to Keycloak, LLDAP, the
	// domains service and the files: they stop the moment the fence
	// stands by (contract §20.5), not at the exit 15 s later. The
	// listeners keep ctx (they answer 503 meanwhile).
	loops, stopLoops := context.WithCancel(ctx)
	defer stopLoops()
	go func() {
		select {
		case <-fence.Lost():
			stopLoops()
		case <-loops.Done():
		}
	}()
	go h.RunReconciler(loops)
	// A guard verified after the start: reconcile at once (the first
	// Reconcile ran against a refused engine).
	go func() {
		select {
		case <-runtimeVerified(rt, cfg.Guard):
			h.TriggerReconcile()
		case <-loops.Done():
		}
	}()
	go h.RunDirectorySync(loops)
	go h.RunSettingsDelivery(loops)
	go h.RunDomainSync(loops, 30*time.Second)
	// The doctor's disk checks: daily (and on demand, after every folder
	// apply); cached in <data>/doctor/scans.json.
	go h.RunDoctorScans(loops, 24*time.Hour)
	go h.RunUsageSampler(loops, usage.Interval)
	go h.RunUsageStorage(loops, 24*time.Hour)
	// The usage metrics (contract §16.2): unset = no listener.
	serveMetrics(ctx, os.Getenv("HUB_METRICS_ADDR"), h)
	// The FIDO metadata (contract §8.1): the cached BLOB, then a daily
	// refresh (and at its nextUpdate) into signin-keycloak.json.
	go h.RunMDS(loops, 24*time.Hour)
	// The opened log's day files older than history_days: daily (and on
	// every history_days change).
	go h.RunHistoryPrune(loops, 24*time.Hour)
	// Impersonations: expiry, not used, the file every minute (D41, D37).
	go h.RunImpersonationExpiry(loops, 5*time.Second)
	// The readers' confirmation of every published document (contract §4
	// "On Kubernetes"; a no-op on Docker and Podman).
	go h.RunPublishConfirm(loops, 2*time.Second)
	// An owed mail void (a wiring, a restore) is retried every 5 min
	// (contract §19.11) and at once when owed.
	go h.RunMailVoidRetry(loops, hub.MailVoidRetryEvery)
	// Each mail domain's MTA-STS policy, through Traefik, every 6 h (P12).
	go h.RunMailPolicyCheck(loops, hub.MailPolicyEvery)
	// VPN providers: identity and dns hooks when due, vpn.json (§16).
	go h.RunVPNMaps(loops, 5*time.Second)
	// SSH access: a compile every minute (temporary memberships ending,
	// host certificates to renew) on top of the change triggers.
	go h.RunSSH(loops, time.Minute)
	// Host care: the running operations, on change and every minute
	// (contract §21.5).
	go h.RunHostCareOps(loops)
	// Servers: link.json, enrolments, polls, renewals, revocations.
	go h.RunServers(loops, 30*time.Second)
	// Scheduled backups (per server, the Hub's TZ), every minute.
	go h.RunBackupSchedules(loops, time.Minute)
	// App updates: the maintenance window's run (the Hub's TZ), every
	// minute (contract §11.12).
	go h.RunAutoUpdates(loops, time.Minute)
	// Kubernetes: the VPN gateway pods, watched (K5: vpn.json follows them
	// at once; nothing published while the watch isn't confirmed).
	go h.RunKubeGateways(loops)
	// Built-in VPN devices: expiry and revocation (V26).
	go h.RunVPNExpiry(loops, 10*time.Second)
	// Keycloak drops its copy of a user deleted straight in LLDAP only when
	// the user is looked up (removeInvalidUsersEnabled; its periodic LDAP
	// sync never removes users): list them all periodically. Keycloak
	// decides per user against LDAP; the Hub deletes nothing. Guarded: an
	// LLDAP that looks wrong (unreachable, admin or service account
	// missing, user count dropped) pauses it (hub/usersweep.go). An
	// unreachable skip retries every minute until success or pause; a
	// success or pause goes back to the normal 15-min interval.
	h.SetUserSweep(ll, kc)
	go runUserSweep(loops, time.Minute, userRevalidateInterval, h)
	// SIGHUP syncs the template sources (core's `./portcullis upgrade`
	// sends it and reads the outcome from <data>/source-sync.json).
	go runOnSignal(loops, hup, func() {
		st := h.SyncSourcesAs(hub.SyncSignal)
		log.Printf("sources: sync on SIGHUP finished (ok=%t)", st.OK)
	})
	// File-sharing holder checks (revoke on leave), on each trigger.
	go h.RunCredentialChecks(loops)
	go h.RunMailSync(loops)
	if dir.Store != nil {
		// Rule groups, exceptions and expiries -> LLDAP membership: every
		// minute (expiries) and after each directory mutation. Started
		// whatever LLDAP looks like at boot (F27): a run while it is
		// unavailable does nothing but still drives the holder check.
		go dir.RunEvaluator(loops, time.Minute)
	}

	addr := env("HUB_LISTEN_ADDR", ":8888")
	peopleAddr := env("HUB_PEOPLE_ADDR", ":8889")
	servers := []*http.Server{newHTTPServer(addr, handler), newHTTPServer(peopleAddr, peopleHandler)}
	// The CLI listener (contract §18.3): /api/cli/v1/* only, behind core's
	// people-cli router and its own proxy secret.
	cliHandler, err := srv.CLIHandler()
	if err != nil {
		log.Fatalf("cli listener: %v", err)
	}
	cliAddr := env("HUB_CLI_ADDR", ":8891")
	servers = append(servers, newHTTPServer(cliAddr, cliHandler))
	log.Printf("CLI listener on %s", cliAddr)
	// The MCP listener (mcp-gate only, contract §15.7): only with its
	// secret. It listens on every Hub network; the secret protects it
	// and no Traefik router targets it (G36).
	if mcp.on {
		mcpHandler, err := srv.MCPHandler()
		if err != nil {
			log.Fatalf("mcp listener: %v", err)
		}
		servers = append(servers, newHTTPServer(mcp.addr, mcpHandler))
		log.Printf("MCP listener on %s (mcp-gate only)", mcp.addr)
	} else {
		log.Printf("MCP listener not started: %s is missing — AI support is off", mcp.file)
	}
	// The host control socket (contract §16): Unix socket only, 0600.
	if hl, err := httpapi.ListenHost(hostSocket); err != nil {
		log.Printf("host control socket not started: %v (./portcullis vpn add-device and friends won't work)", err)
	} else {
		hs := &http.Server{Handler: httpapi.LeaderGate(fence, httpapi.HostHandler(h)), ReadHeaderTimeout: 10 * time.Second}
		go hs.Serve(hl)
		go func() { <-ctx.Done(); hs.Close() }()
	}
	go func() {
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		for _, s := range servers {
			s.Shutdown(shutdown)
		}
	}()
	log.Printf("Hub listening on %s, people on %s (domain: %s, runtime: %s)", addr, peopleAddr, cfg.Domain, kind)
	errc := make(chan error, len(servers))
	for _, s := range servers {
		go func() { errc <- s.ListenAndServe() }()
	}
	for range servers {
		if err := <-errc; err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatal(err)
		}
	}
	// Background backups / restores / deletes get a bounded time to finish
	// (core's stop_grace_period for the hub is longer); one still running
	// is marked interrupted at the next start.
	if !h.WaitTimeout(shutdownWait) {
		log.Printf("shutdown: background instance operations still running after %s — they are marked interrupted at the next start", shutdownWait)
	}
}

// startFence installs f as the write gate, runs it and waits until it
// leads (Always: at once). lost runs when f stops leading while ctx is
// still live (never for Always).
func startFence(ctx context.Context, f *leader.Fence, lost func()) {
	fsutil.SetWriteGate(f.Check)
	fsutil.SetWriteGateLost(f.Lost())
	go func() {
		f.Run(ctx)
		if ctx.Err() == nil {
			lost()
		}
	}()
	if !f.Leading() {
		log.Printf("leader: waiting for the Lease %s (another Hub may be the active writer)", leaseName)
	}
	if err := f.WaitLeading(ctx); err != nil {
		log.Fatalf("leader: %v", err)
	}
}

// mcpListener is the MCP listener's configuration (contract §15.7).
type mcpListener struct {
	addr, file, secret string
	on                 bool
}

// mcpListenerFromEnv reads HUB_MCP_ADDR (default :8890) and
// HUB_MCP_GATE_SECRET_FILE (default /run/portcullis/mcp-gate/hub-secret,
// core's mount): a missing file = off; a short or unreadable one is an
// error (the Hub refuses to start).
func mcpListenerFromEnv(getenv func(string) string) (mcpListener, error) {
	l := mcpListener{addr: getenv("HUB_MCP_ADDR"), file: getenv("HUB_MCP_GATE_SECRET_FILE")}
	if l.addr == "" {
		l.addr = ":8890"
	}
	if l.file == "" {
		l.file = "/run/portcullis/mcp-gate/hub-secret"
	}
	var err error
	l.secret, l.on, err = httpapi.LoadMCPSecret(l.file)
	return l, err
}

// userRevalidateInterval: how often Keycloak's users are listed (each
// one validated against LDAP).
const userRevalidateInterval = 15 * time.Minute

// runEvery runs fn after first, then every interval, until ctx ends.
func runEvery(ctx context.Context, first, interval time.Duration, fn func()) {
	t := time.NewTimer(first)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			fn()
			t.Reset(interval)
		}
	}
}

// runUserSweep runs the guarded sweep with adaptive retry: after an
// unreachable skip, it retries every hub.sweepRetry (1 minute) until a run
// completes or pauses, then goes back to the normal interval.
func runUserSweep(ctx context.Context, first, normalInterval time.Duration, h *hub.Hub) {
	t := time.NewTimer(first)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			rctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
			h.RunUserSweep(rctx)
			cancel()
			st := h.UserSweep()
			// An unreachable skip retries soon; a success or pause goes
			// back to the normal interval.
			next := normalInterval
			if st.Skipped != "" {
				next = hub.SweepRetryInterval()
			}
			t.Reset(next)
		}
	}
}

// runOnSignal runs fn (one at a time) for each signal on ch until ctx
// ends.
func runOnSignal(ctx context.Context, ch <-chan os.Signal, fn func()) {
	for {
		select {
		case <-ctx.Done():
			return
		case <-ch:
			fn()
		}
	}
}

// shutdownWait bounds the wait for background operations on shutdown.
const shutdownWait = 50 * time.Second

// newHTTPServer: both listeners use the same timeouts.
func newHTTPServer(addr string, h http.Handler) *http.Server {
	return &http.Server{
		Addr:              addr,
		Handler:           h,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       2 * time.Minute,
	}
}

// directoryHub is what the directory's change hooks drive.
type directoryHub interface {
	TriggerDirectorySync()
	TriggerCredentialCheck()
	MarkInventoryStale()
	TriggerVPNPublish()
	TriggerSSHCompile()
}

// wireDirectoryHooks sets dir's OnChange and OnEvaluated (both
// non-blocking). Expiries, user attributes and Keycloak mappers follow
// every directory change (coalesced in the Hub's background sync); so
// does the file-sharing holder check, at once (contract §13.16: Hub-made
// removals revoke with no debounce). The holder check also follows every
// evaluator run: its 60 s tick catches edits made straight in LLDAP
// (F27).
func wireDirectoryHooks(dir *directory.Service, h directoryHub) {
	dir.OnChange = func() {
		// Who has which sign-in method may have changed (a passkey
		// removed, an account created or deleted): the next guarded save
		// reads it again.
		h.MarkInventoryStale()
		h.TriggerDirectorySync()
		h.TriggerCredentialCheck()
		// A person left, was disabled or re-created: their devices drop
		// out of vpn.json (contract §16).
		h.TriggerVPNPublish()
		// Membership drives SSH principals, accounts and revocation on
		// leave (contract §18.12).
		h.TriggerSSHCompile()
	}
	dir.OnEvaluated = func() {
		h.TriggerCredentialCheck()
		h.TriggerSSHCompile()
	}
}

// vpnDocGIDFromEnv is HUB_VPN_DOC_GID (default hub.DefaultVPNDocGID):
// vpn.json's group, an integer 1–65535 other than the Hub's own group
// 10001 (wg must never get the Hub's group); anything else refuses the
// start.
func vpnDocGIDFromEnv(getenv func(string) string) (int, error) {
	raw := getenv("HUB_VPN_DOC_GID")
	if raw == "" {
		return hub.DefaultVPNDocGID, nil
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n < 1 || n > 65535 || n == 10001 || strconv.Itoa(n) != raw {
		return 0, fmt.Errorf("HUB_VPN_DOC_GID must be a group id 1–65535 other than 10001 (the Hub's own group)")
	}
	return n, nil
}

// Servers' environment defaults (contract §17.2).
const (
	defaultLinkDocDir = "/link-doc"
	defaultLinkDocGID = 10009
	defaultLinkProxy  = "172.31.254.83:3128"
)

func dirExists(p string) bool {
	fi, err := os.Stat(p)
	return err == nil && fi.IsDir()
}

// linkFromEnv is HUB_LINK_DOC_DIR (default /link-doc), HUB_LINK_DOC_GID
// (default 10009, 1–65535, never 10001), HUB_LINK_PROXY (default
// 172.31.254.83:3128, an IPv4:port) and HUB_RELAY_IMAGE (required when
// the link_doc directory exists: pinned by digest or :edge).
func linkFromEnv(getenv func(string) string, exists func(string) bool, vpnGID int) (dir string, gid int, proxy, relay string, err error) {
	dir = getenv("HUB_LINK_DOC_DIR")
	if dir == "" {
		dir = defaultLinkDocDir
	}
	if !filepath.IsAbs(dir) || filepath.Clean(dir) != dir {
		return "", 0, "", "", fmt.Errorf("HUB_LINK_DOC_DIR must be an absolute, clean path")
	}
	gid = defaultLinkDocGID
	if raw := getenv("HUB_LINK_DOC_GID"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 || n > 65535 || n == 10001 || strconv.Itoa(n) != raw {
			return "", 0, "", "", fmt.Errorf("HUB_LINK_DOC_GID must be a group id 1–65535 other than 10001 (the Hub's own group)")
		}
		gid = n
	}
	if gid == vpnGID {
		return "", 0, "", "", fmt.Errorf("HUB_LINK_DOC_GID must differ from HUB_VPN_DOC_GID (each document's group is its own)")
	}
	proxy = getenv("HUB_LINK_PROXY")
	if proxy == "" {
		proxy = defaultLinkProxy
	}
	if ap, err := netip.ParseAddrPort(proxy); err != nil || !ap.Addr().Is4() || ap.Port() == 0 || ap.String() != proxy {
		return "", 0, "", "", fmt.Errorf("HUB_LINK_PROXY must be an IPv4 address and port")
	}
	relay = getenv("HUB_RELAY_IMAGE")
	if exists(dir) {
		if !hub.RelayImageOK(relay) {
			return "", 0, "", "", fmt.Errorf("HUB_RELAY_IMAGE must be set to the relay image, pinned by digest (@sha256:…) or :edge")
		}
	} else if relay != "" && !hub.RelayImageOK(relay) {
		return "", 0, "", "", fmt.Errorf("HUB_RELAY_IMAGE must be pinned by digest (@sha256:…) or :edge")
	}
	return dir, gid, proxy, relay, nil
}
