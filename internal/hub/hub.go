// Package hub is the Hub's application core: template catalog, per-app
// lifecycle (enable/disable/restart) with per-app locking, env/override
// generation, template sources, the group-gate policy file and the
// state-vs-Docker reconcile loop. HTTP lives in internal/httpapi.
package hub

import (
	"context"
	"errors"
	"fmt"
	"log"
	"maps"
	"net/http"
	"net/netip"
	"os"
	"path"
	"path/filepath"
	"reflect"
	"slices"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/portcullis/hub/internal/fsutil"
	"github.com/portcullis/hub/internal/publish"
	"github.com/portcullis/hub/internal/runtime/kube"

	"github.com/portcullis/hub/internal/runtime"

	"golang.org/x/sync/singleflight"

	"github.com/portcullis/hub/internal/confirm"
	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/docker"
	"github.com/portcullis/hub/internal/freshauth"
	"github.com/portcullis/hub/internal/idmap"
	"github.com/portcullis/hub/internal/keycloak"
	"github.com/portcullis/hub/internal/lldap"
	"github.com/portcullis/hub/internal/policy"
	"github.com/portcullis/hub/internal/settings"
	"github.com/portcullis/hub/internal/state"
	"github.com/portcullis/hub/internal/templates"
)

// ProjectPrefix prefixes every app's compose project name.
const ProjectPrefix = runtime.ProjectPrefix

const (
	execTimeout = 15 * time.Minute
	gitTimeout  = 5 * time.Minute
)

// Config is the Hub's static configuration.
type Config struct {
	ProjectDir     string // core checkout as seen by the Hub (container path)
	ProjectHostDir string // same checkout as seen by the Docker daemon (host path)
	DataDir        string // writable state: state.yaml, env/, overrides/, repos/, policy file
	// CoreTextfileDir is core's textfile metrics directory, read-only
	// (HUB_CORE_TEXTFILE_DIR; "" = <ProjectDir>/monitoring/textfile): the
	// Backups tab's core backup times (corebackup.go).
	CoreTextfileDir string
	Domain          string
	// DefaultTemplatesURL is cloned as source "portcullis" when no source
	// is configured.
	DefaultTemplatesURL string
	// ReconcileInterval is the periodic drift check (default 60s).
	ReconcileInterval time.Duration
	// SyncSourcesAtStart: Init fast-forwards the git sources before the
	// first policy write (HUB_SYNC_SOURCES_AT_START, default on), so an
	// upgraded Hub never judges a stale template checkout.
	SyncSourcesAtStart bool
	// OverrideBindRoots is HUB_OVERRIDE_BIND_ROOTS: host directories custom
	// overrides may bind-mount from ("" = /srv:/mnt:/media).
	OverrideBindRoots string
	// AppFilesDir is where the Hub writes settings data files (contract
	// §13.7; "" = <ProjectDir>/appfiles, core's ./appfiles mount;
	// HUB_APPFILES_DIR overrides it). AppFilesHostDir is the same
	// directory as the Docker daemon sees it, for the override's bind
	// mounts ("" = <ProjectHostDir>/appfiles; the two are set together
	// or not at all: New refuses one without the other).
	AppFilesDir     string
	AppFilesHostDir string
	// FixerImage replaces the shared-folder fixer's image (contract §6): the
	// Hub's own image ID otherwise. Development only (main honours
	// HUB_FIXER_IMAGE only with HUB_DEV=1); must be pinned by @sha256.
	FixerImage string
	// SecretsDir is HUB_SECRETS_DIR, the hub_secrets volume as the Hub sees
	// it (contract §6, §13.16; "" = none: per-person passwords are
	// unavailable). SecretsVolume is its Docker name (HUB_SECRETS_VOLUME,
	// "" = DefaultSecretsVolume), mounted into apps by subpath.
	SecretsDir    string
	SecretsVolume string
	// MailAPIURL is HUB_MAIL_API_URL ("" = http://mail-api:<api.port>
	// of the wired block, contract §19.1); MailSlotDir HUB_MAIL_SLOT_DIR
	// (the mail_slot volume, "" = /mail-slot).
	MailAPIURL  string
	MailSlotDir string
	// MailProviderSlotDir is HUB_MAIL_PROVIDER_SLOT_DIR (the
	// mail_provider_slot volume, rw in the Hub; "" = no slot): the wired
	// provider's gate files at its root (Ruling R-POD2).
	MailProviderSlotDir string
	// MailGID is the mail gate's group (0 = 2000, CT_GID_MAIL_PROVIDER;
	// tests use their own).
	MailGID int
	// MailPolicyAddr is where the MTA-STS policy check dials Traefik's
	// websecure ("" = traefik:443 on portcullis-proxy; tests).
	MailPolicyAddr string
	// MCPGateRecipientFile is HUB_MCP_GATE_RECIPIENT_FILE, the gate's age
	// recipient (contract §15.4; "" or unreadable = no gate: Settings → AI
	// shows gate_present false).
	MCPGateRecipientFile string
	// MCPListener: the MCP listener (HUB_MCP_ADDR, contract §15.7) runs —
	// main read a usable HUB_MCP_GATE_SECRET_FILE. false = the gate can't
	// reach the Hub (no mint, no Portcullis MCP), so AI support is off:
	// mcp-gate.json says enabled: false.
	MCPListener bool
	// MCPGateDataDir is HUB_MCP_GATE_DATA_DIR (core mounts mcp_gate_data
	// read-only at /mcp-gate-data): the gate's access.jsonl (§15.8) is
	// read there ("" = no access log: MyAI / AccessLog answer 503).
	MCPGateDataDir string
	// GroupGateDataDir is HUB_GROUP_GATE_DATA_DIR (core mounts
	// group_gate_data read-write at /group-gate-data): group-gate's opened
	// log is <dir>/opened, read for the sign-in history and pruned to
	// history_days (contract §8.2; "" = no opened log: that source is
	// unknown).
	GroupGateDataDir string
	// GateLogs is HUB_GATE_LOG_SOURCES=http (Kubernetes HA, contract
	// §20.10): the opened log, the access log and wg's status read from
	// the replicas' read-only ports instead of GroupGateDataDir,
	// MCPGateDataDir and VPNStatusFile (main leaves those ""). nil = the
	// files (Docker, Podman, single-node Kubernetes).
	GateLogs *GateLogSources
	// FIDOMDSURL is HUB_FIDO_MDS_URL, the FIDO Alliance MDS BLOB (contract
	// §8.1; "" = no fetching: no authenticators, passkeys register as
	// synced). Cached at <DataDir>/signin/mds.jwt.
	FIDOMDSURL string
	// ExtraAuthenticators is HUB_SIGNIN_EXTRA_AUTHENTICATORS (development
	// only: main honours it only with HUB_DEV=1), a JSON file of extra
	// trust-list entries merged over the FIDO list on every publish
	// (signin_mds.go).
	ExtraAuthenticators string
	// Dev is HUB_DEV=1: the extra authenticators are used only with it
	// (defence in depth: main refuses the file without it).
	Dev bool
	// ClientCertTTL is HUB_CLIENT_CERT_TTL (core's CLIENT_CERT_TTL, the
	// browser-cert role's max_ttl): its whole days are browser_cert_days'
	// ceiling (contract §8.1 "Limits"). main refuses to start under one
	// day; 0 here (tests) is a ceiling of 0: no lifetime is allowed.
	ClientCertTTL time.Duration
	// CertExpiryWarnDays is HUB_CERT_EXPIRY_WARN_DAYS read with core's
	// grammar (ParseCertExpiryWarnDays: ^[0-9]+$, else 7): a certificate
	// with fewer days left is "expiring" (contract §5.1). main always
	// sets it; 0 means nothing is ever expiring.
	CertExpiryWarnDays int
	// AccountURL is Keycloak's account console signing-in page
	// (https://<Keycloak's public host>/realms/portcullis/account/account-security/signing-in,
	// main: from HUB_KEYCLOAK_PUBLIC_URL), where people add passkeys and
	// security keys: the Sign-in page's "+ Add" ("" = no link).
	AccountURL string
	// ImpersonationMaxMinutes is HUB_IMPERSONATION_MAX_MINUTES (contract
	// §8.1 "Impersonation": 1–30, main refuses anything else; 0 here, in
	// tests, is the default 30).
	ImpersonationMaxMinutes int
	// TimeZone is TZ as main read it at startup, raw and unvalidated ("" =
	// not set); GET /api/session's time_zone validates it (httpapi
	// Server.timeZone: a leading ':' stripped, "Local" or an unknown zone
	// is "UTC").
	TimeZone string
	// Runtime is HUB_CONTAINER_RUNTIME (contract §6: docker or podman;
	// main refuses anything else) and Guard the engine guard verifying it
	// (main sets both). A nil Guard (unit tests) is never verified:
	// RuntimeView says verified false and the doctor gets no engine
	// inputs. Gates compare Runtime == runtime.KindPodman only.
	Runtime runtime.Kind
	Guard   *docker.Guard
	// SelfImage is HUB_SELF_IMAGE (Kubernetes: the Hub's own image by
	// digest, the helper pods' and init containers' image).
	SelfImage string
	// VPNStatusFile is HUB_VPN_STATUS_FILE, wg's status.json (contract
	// §16; main's default /wg-data/status.json; "" = wg is never up).
	VPNStatusFile string
	// VPNDocDir is HUB_VPN_DOC_DIR, the vpn_doc volume vpn.json is
	// written to (contract §4, §16; main's default /vpn-doc; "" = no
	// vpn.json: unit tests). VPNDocGID is HUB_VPN_DOC_GID, the file's
	// group (shared only with wg and group-gate).
	VPNDocDir string
	VPNDocGID int
	// SSHBreakglassFile is HUB_SSH_BREAKGLASS_FILE, core's break-glass
	// record (mounted read-only; "" = none; contract §18.13).
	SSHBreakglassFile string
	// LinkDocDir is HUB_LINK_DOC_DIR, the link_doc volume link.json is
	// written to ("" = Servers off, contract §17.2); LinkDocGID its
	// group (HUB_LINK_DOC_GID). LinkProxy is HUB_LINK_PROXY, link's
	// control CONNECT listener; RelayImage HUB_RELAY_IMAGE.
	LinkDocDir string
	LinkDocGID int
	LinkProxy  string
	RelayImage string
	// HostCareDir is HUB_HOSTCARE_DIR, host care's input directory (contract
	// §21.1), there only while host care is on and never made by the Hub;
	// HostCareStatusFile is HUB_HOSTCARE_STATUS_FILE, hostcare's status.json.
	HostCareDir        string
	HostCareStatusFile string
	// NodeadmURL is HUB_NODEADM_URL, nodeadm's internal API (contract
	// §20.2; main: nodeadm.DefaultURL on Kubernetes, "" elsewhere = no
	// cluster nodes).
	NodeadmURL string
	// AppsNamespace / CoreNamespace are the Kubernetes apps and core
	// namespaces (HUB_APPS_NAMESPACE, the ServiceAccount's), the N−1
	// check's (contract §20.7; "" = the chart's defaults).
	AppsNamespace, CoreNamespace string
	// HA is HUB_HA=on (contract §20.1 "HA mode": core's chart sets it
	// with ha.enabled): GET /api/ha's enabled.
	HA bool
	// BackupDestination is HUB_BACKUP_DESTINATION=set (core's chart, when
	// PORTCULLIS_BACKUP_S3_URL is set): the offsite destination's presence
	// only, never its credentials (HA checklist backup_destination).
	BackupDestination bool
	// DNSProvider is HUB_DNS_PROVIDER (core's chart, Kubernetes): the main
	// domain's DNS provider id, not a secret ("" = core.env's DNS_PROVIDER,
	// else unknown). The HA page's provider name and Porkbun's note.
	DNSProvider string
	// ClockOffset reads HUB_DEV_CLOCK_OFFSET_FILE's duration (core's e2e,
	// e2etest builds only: internal/e2etest), added to h.now(); nil
	// otherwise.
	ClockOffset func() time.Duration
	// VPNNet overrides portcullis-vpn's subnet (tests; zero = the core
	// env's PORTCULLIS_VPN_NET, default 172.31.254.0/26).
	VPNNet netip.Prefix
}

// IdP manages the OIDC clients templates declare.
type IdP interface {
	// RegisterClient creates or reconciles a client; created: this call
	// created it (an enable's Stop deletes only those).
	RegisterClient(ctx context.Context, s keycloak.ClientSpec) (created bool, err error)
	// UpdateClientHosts moves an instance client's redirect URIs and web
	// origins to new hostnames (keycloak.Client.UpdateClientHosts).
	UpdateClientHosts(ctx context.Context, s keycloak.ClientSpec, oldURIs []string, hostMap map[string]string) error
	// UpdateForwardAuthCallbacks adds/removes extra-domain callback URIs
	// on portcullis-forward-auth (contract §5).
	UpdateForwardAuthCallbacks(ctx context.Context, add, remove []string) error
	// EnsureClientAccess / RemoveClientAccess manage an instance client's
	// access role, group mapping and access flow (contract §8).
	EnsureClientAccess(ctx context.Context, s keycloak.AccessSpec) error
	RemoveClientAccess(ctx context.Context, clientID, owner string, allowedHosts []string) error
	// DeleteClient deletes a client tagged with owner (guarded delete);
	// missing = nil, anything else of someone else's = *ConflictError.
	DeleteClient(ctx context.Context, clientID, owner string) error
	// EnsureSettingClaims / RemoveSettingClaims manage an instance
	// client's per-person setting claims (contract §13.6: LDAP mappers
	// and that client's protocol mappers portcullis-setting-<attr>; only
	// a client tagged with owner, else *ConflictError).
	EnsureSettingClaims(ctx context.Context, clientID, owner string, claims []keycloak.SettingClaim) error
	RemoveSettingClaims(ctx context.Context, clientID, owner string, attrs []string) error
}

// Groups manages app instances' LLDAP groups through the Users & Groups
// guardrails (directory.Service: CreateGroup / DeleteGroup as actor,
// audited there). Warnings are reported, not errors.
//
// actor must be an administrator the Users & Groups side resolves
// (directory CallerFor + lldap_admin): ResolveActor checks that, and the
// Hub calls it before any destructive step of an operation that will
// need the groups (delete, restore into a new id), so a bad actor fails
// before anything changes.
type Groups interface {
	ResolveActor(ctx context.Context, actor directory.Actor) error
	CreateInstanceGroup(ctx context.Context, actor directory.Actor, name string) (created bool, warnings []string, err error)
	// MissingInstanceGroups returns the names that are no LLDAP group
	// (read-only; an error: unknown, nothing is created).
	MissingInstanceGroups(ctx context.Context, names []string) ([]string, error)
	DeleteInstanceGroup(ctx context.Context, actor directory.Actor, name string) ([]string, error)
	// CheckBindGroups checks the groups an instance is bound to (contract
	// §11.9 groups mode "existing"; "" = none of that kind): each must
	// exist (400 "unknown group <name>"), the users group may not be a
	// built-in, administrator or permission group (400); Users & Groups
	// down is 503. It answers the names as LLDAP has them.
	CheckBindGroups(ctx context.Context, users, admins string) (string, string, error)
}

// People is the directory as per-person and per-group settings read it
// (directory.Service): LLDAP membership with group ids, and whether a
// group may hold a privileged value. Network calls: never call them
// holding mu (lock order: directory s.mu → Hub.mu).
type People interface {
	Membership(ctx context.Context, now time.Time) (*directory.Membership, error)
	// GroupMembership is Membership narrowed to one group's members (every
	// user for ""), read now — never a shared recent read — with the same
	// answer for "member, not expired, which uuid" (the VPN owner check,
	// directory.Service.GroupMembership).
	GroupMembership(ctx context.Context, group string, now time.Time) (*directory.Membership, error)
	PrivilegeProblem(ctx context.Context, group string) (string, error)
}

// SetPeople wires the directory for per-person / per-group settings (nil:
// such saves are 503, populations unknown).
func (h *Hub) SetPeople(p People) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.people = p
}

// FolderSource resolves a shared folder (project 2) to its host
// directory. It is called under the Hub lock: it must answer from
// memory, never over the network.
type FolderSource interface {
	FolderHostPath(id, subpath string) (string, error)
}

// SetFolderSource sets where shared-folder path values resolve.
func (h *Hub) SetFolderSource(f FolderSource) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.folders = f
}

// Kinds is the Hub's settings type registry.
func (h *Hub) Kinds() *settings.Registry { return h.kinds }

// Hub is the application core. All exported methods are safe for
// concurrent use.
type Hub struct {
	cfg Config
	// navDoctor: GET /api/nav-counts's doctor run, reused 10 s
	// (doctor_nav.go; its own lock).
	navDoctor navDoctorCache
	// kinds is the settings type registry (immutable after New).
	kinds *settings.Registry
	// folders resolves shared-folder path values (project 2; SetFolderSource;
	// nil = not available: folder:… values are refused). Guarded by mu.
	folders FolderSource
	// folderLocks: per shared folder id, the *sync.Mutex its operations
	// try-lock (folders.go folderLock).
	folderLocks sync.Map
	// folderApplying: instance → the shared folder whose assignment or
	// undo is running on it (folderassign.go; pendingLocked answers 409,
	// ruling 6). Guarded by mu.
	folderApplying map[string]string
	// archiveMu guards archiveLeases: per backup archive (relative name),
	// how many restores are using it (leaseArchive); DeleteBackup holds
	// it while it checks and removes, so a restore and a delete of the
	// same archive never overlap.
	archiveMu     sync.Mutex
	archiveLeases map[string]int
	// testHookAdoptRegistered, if set, runs in adoptTemplateEnvAdditions
	// after the registrations, before the .env write; an error ends it
	// there (a simulated crash).
	testHookAdoptRegistered func(id string) error
	// startedAt: when each instance last started cleanly (startUp, under
	// mu): runtime gids read before it are not judged (H11 M6).
	startedAt map[string]time.Time
	// testHookSave, if set, runs in SaveSettings between its checks
	// outside mu and the commit under mu (tests: a race with an
	// assignment).
	testHookSave func()
	// testHookManageDefined, if set, runs in manage_as_folder's apply
	// right after the definition is created, before the assignment is
	// validated (doctorfix.go).
	testHookManageDefined func()
	// rt is the primary's runtime (nil: unit tests without one); srv the
	// worker servers' runtimes and which instance runs where (rtfor.go).
	rt runtime.Instances
	// avail serialises the availability gate's check and save, and the
	// enable gate (availability.go; taken after an instance's lock).
	avail   sync.Mutex
	srv     *serverRegistry
	srvOnce sync.Once
	// Worker servers (servers*.go): srvMu (a leaf lock, never held with
	// mu or across a network call) guards signer, enrols (the join codes'
	// secrets, memory only), polls and ctlSerial; nodeMu serialises the
	// control certificate's issuance; srvT the timings and test hooks.
	srvMu     sync.Mutex
	signer    NodeSigner
	enrols    map[string]*enrolRun
	polls     map[string]*pollState
	ctlSerial string
	nodeMu    sync.Mutex
	srvT      serverTimings
	// cl is the cluster-node wiring (servers_cluster.go).
	cl clusterNodes
	// ha is the HA page's reads (ha.go).
	ha haPage
	// live: the Live page's shared read and its cache (live.go).
	live liveState
	// revokeLocks: per server, the *sync.Mutex advanceRevoke holds.
	revokeLocks sync.Map
	// inflight: owed serials whose sign → send → pin op still runs
	// (drainOwed skips them; empty after a restart); removing: servers a
	// RemoveServer is taking away (no placement meanwhile). Guarded by mu.
	inflight map[string]bool
	removing map[string]bool
	// rotateFail: server → why its revocation's rotation failed (srvMu).
	rotateFail map[string]string
	// placementInvalid: placed instance → why its template can't run on
	// a worker any more (srvMu; doctor server_placement_invalid).
	placementInvalid map[string]string
	// testHookMove runs at each move phase's start (tests: a failure).
	testHookMove func(phase string) error
	// testHookForget runs in a forget once the instance lock is held
	// (tests: a restore elsewhere finishing meanwhile, L5).
	testHookForget func(id string)
	// moveOwners: instance ids a move, an undo or a move recovery is
	// running for (the only ones composeUp starts while moving).
	moveOwners sync.Map
	// dbOwners: instances whose database upgrade (or its recovery) runs:
	// its own probes and ups pass the stopped-upgrade journal check.
	dbOwners sync.Map
	// overridePreflight: instance → the server and overridden image
	// refs its last start preflight-pulled (placedImages).
	overridePreflight sync.Map
	// copyRemoveFail: instance → where (and why) removing a kept copy
	// failed (srvMu; the doctor's server_copy_not_removed).
	copyRemoveFail map[string]string
	// lastPush: instance → the server its last successful bundle push
	// went to (an owed removal there is settled only after it).
	lastPush sync.Map
	idp      IdP
	attrs    AttrStore // LLDAP user attributes (setting claims); nil: none
	// fixerImage caches selfImage (fixer.go; guarded by fixerMu, never
	// mu); mountinfo reads /proc/self/mountinfo (test-settable).
	fixerMu    sync.Mutex
	fixerImage string
	mountinfo  func() ([]byte, error)
	// reloadDegraded: instance → true while its last reload restarted
	// the pod instead (Kubernetes; doctor reload_degraded).
	reloadDegraded sync.Map
	// readIDMaps reads the Hub's own uid_map / gid_map (runtime_engine.go;
	// nil = /proc/self, test-settable).
	readIDMaps func() (uid, gid idmap.Map, err error)
	// selinuxMu guards the engine's cached SELinux flag
	// (doctor_engine.go engineSELinux; a leaf lock).
	selinuxMu    sync.Mutex
	selinuxKnown bool
	selinuxOn    bool
	// engineAPI: the engine's API version, read with selinuxOn.
	engineAPI string
	// The doctor's disk scans (doctorscan.go): scanMu = one scan at a
	// time (try-lock, 409); scanCacheMu (a leaf lock, never held with a
	// fixer or docker call) guards scanData, the <data>/doctor/scans.json
	// cache (nil = not loaded yet) and scanCtx, the scheduler's context
	// (on-demand scans stop with it); scanStartDelay: the first scheduled
	// scan's delay (0 = defaultScanStartDelay; tests).
	scanMu         sync.Mutex
	scanCacheMu    sync.Mutex
	scanData       *scanFile
	scanCtx        context.Context
	scanStartDelay time.Duration
	// gidExecs: per container, gid-check execs that timed out (Docker
	// can't kill them; under scanCacheMu, M8).
	gidExecs map[string][]string
	// The main domain's A / AAAA lookup (localnet.go): lookupIP
	// (test-settable), its cache under dnsMu (never mu).
	lookupIP lookupIPFunc
	dnsMu    sync.Mutex
	dnsCache dnsCache
	// domains lists the main and enrolled domains (hosts.go); audit
	// receives instance operations (SetAudit). Both guarded by mu.
	domains DomainSource
	audit   Auditor
	// groups creates / deletes instance groups (SetGroups; nil = not
	// available: a warning). Guarded by mu.
	groups Groups
	// people reads LLDAP membership for per-person settings (SetPeople;
	// nil = not available). Guarded by mu.
	people People
	// freshAuth verifies fresh-auth proofs, per listener (freshauth.go;
	// none: refused).
	freshAuth map[string]FreshAuth
	// freshAuthReady: the last ensure of the fresh-auth Keycloak client
	// succeeded (runAttrSync); false at start and after any failure —
	// e.g. an untagged client of that id (*keycloak.ConflictError) — so
	// every proof is refused until the client is known to be right.
	freshAuthReady atomic.Bool
	// The settings delivery engine (deliver.go). deliveryMu guards queued
	// (debounced and re-queued runs per instance) and deliveryStatus (the
	// last outcome per instance and unit, mirrored in delivered.json).
	// deliverLocks: per instance, the *sync.Mutex every run holds.
	deliveryMu     sync.Mutex
	queued         map[string]*queuedDelivery
	deliveryStatus map[string]map[string]UnitResult
	lastTrigger    map[string]Trigger
	// lastMembers: user → groups (expired left out) at the last
	// TriggerMembershipDelivery, to tell a removal (under deliveryMu).
	lastMembers  map[string]map[string]bool
	deliverLocks sync.Map
	// entryLimit: refused people-entry saves per caller (entries.go);
	// entryNow its clock (nil: time.Now; tests set it).
	entryLimit entryLimiter
	entryNow   func() time.Time
	// hookExecs: per instance, a timed-out hook exec that may still run
	// (deliver_hooks.go; under deliveryMu).
	hookExecs map[string]timedOutExec
	// hookStuck: per instance, re-queues since the last real trigger
	// while a timed-out exec still runs (under deliveryMu).
	hookStuck map[string]int
	// The engine's clock (test-settable): afterFunc arms a timer (returns
	// its stop), sleep waits out the reload grace period.
	afterFunc func(d time.Duration, f func()) (stop func() bool)
	sleep     func(ctx context.Context, d time.Duration) error
	// deliverHook, if set, is called at engine stages (tests).
	deliverHook func(id, stage string)
	// domainsAPI is core's domains service (domains.go; nil = not
	// configured); domainsReachable: its last call succeeded. Both guarded
	// by mu. domainOpMu serialises enroll / token / delete (held across
	// the service calls, never together with mu).
	domainsAPI DomainsAPI
	// mailAPI is core's mailctl (mail_core.go; nil = not connected:
	// mail is off for the Hub, contract §19.1).
	mailAPI MailAPI
	// mailClients caches the wired provider's client (mail_slot.go);
	// mailModeForRender forces a render's mail mode (mailOverrideLocked,
	// under mu).
	mailClients       mailClients
	mailModeForRender *mailMode
	// mailRendered is each mail instance's mode at its last override
	// render: startUp refuses an up whose mode changed since.
	mailRendered mailUpModes
	// mailVoid is the last void's outcome; mailBootstrapWait and
	// mailPollEvery shorten the void's waits in tests.
	mailVoid mailVoidState
	// mailUpModes: each mail instance's mode at its last up (Ruling
	// T8-void).
	mailUpModes       mailUpModes
	mailBootstrapWait time.Duration
	// mailUnreach: since when the wired provider hasn't answered the
	// doctor (mail_provider_unreachable after 10 min).
	mailUnreach struct {
		mu    sync.Mutex
		since time.Time
		why   string
	}
	// testHookDeleteBeforeLock runs between a delete's first mail check
	// and its instance lock (tests).
	testHookDeleteBeforeLock func(id string)
	// mailStopWait bounds one owed down of a held provider (0: 2 min).
	mailStopWait  time.Duration
	mailPollEvery time.Duration
	// mailVoidKick wakes RunMailVoidRetry (kickMailVoid).
	mailVoidKick chan struct{}
	// mailSenderSig: the enabled mail_sender instances at the last
	// rebuild (kickMailSendersLocked).
	mailSenderSig string
	// senderEnabling: mail_sender instances whose enable is preparing
	// their sender before the first start (enableSender); wanted like
	// enabled ones meanwhile. Guarded by mu.
	senderEnabling map[string]bool
	// hubMailDial: SendHubMail's dialer (tests; nil = the default).
	hubMailDial hubMailDialer
	// mailSlotOp serialises every mail wire, unwire, switch and
	// re-confirm (lockMailSlot: a second one is refused 409);
	// testHookMailSlotLocked runs once an op holds its locks, before its
	// re-check (tests).
	mailSlotOp sync.Mutex
	// mailDNSProb: refused mail sets and MTA-STS policies per domain.
	mailDNSProb mailDNSProblems
	// mailLAN: the LAN-only verification's last breach.
	mailLAN                mailLANOnly
	testHookMailSlotLocked func(op string)
	domainsReachable       bool
	// domainsDeleting: names a DeleteDomain is removing (not assignable
	// meanwhile); domainsGen changes with every domain operation's commit,
	// so a RefreshDomains that started before it drops its stale list.
	domainsDeleting map[string]bool
	domainsGen      uint64
	domainOpMu      sync.Mutex

	// discoverMu serializes Discover: it loads (and renders the notes of)
	// the templates without mu, then swaps the catalog in under mu.
	discoverMu sync.Mutex

	// mu guards st and templates. Never hold it across docker/network calls.
	mu        sync.RWMutex
	st        *state.AppState
	templates []templates.Template // the catalog, by template id
	// catalogGen counts catalog replacements (Discover): a create's setup
	// values checked against one catalog commit only against it.
	catalogGen uint64
	// instances are the instance views (instances.go): the default
	// instance of every catalog template plus state's instances.
	instances []templates.Template
	// brokenInstances: instance id → why it has no view (template missing
	// or its hostnames no longer fit); listed with state "error".
	brokenInstances map[string]string
	// hostHeaders: per instance, the header deliveries last delivered
	// (deliver_headers.go): host → header suffix → user → value. Not in
	// delivered.json: Init reads it back from user-attributes.json's
	// hosts section (seedHostHeaders); disabled / view-less instances'
	// records are dropped (rebuildLocked).
	hostHeaders map[string]map[string]map[string]map[string]string
	// allTemplates is every template discovered in any source (duplicates
	// and skipped ones included): their default names are reserved
	// (§11.1). templateIDs are their ids.
	allTemplates []templates.Template
	// keptViews: the kept template versions (dbkept.go), instance → its
	// template as its snapshot has it; loaded by Discover.
	keptViews map[string]templates.Template
	// dbArchiveDrops: a restore's refused archived data versions, until it
	// audits them (dbversions.go).
	dbArchiveDrops map[string][]string
	templateIDs    map[string]bool

	// appOps serialises lifecycle operations per app so the slow parts can
	// run without holding mu.
	appOps    sync.Map
	sourceOps sync.Map
	// holdFailed: instances whose app-update hold failed at a sync
	// (updates_hold.go): their ups are refused until a sync holds them.
	holdFailed sync.Map
	// autoTried: instance → the window (its date) the window's run tried
	// it in (updates_auto.go).
	autoTried sync.Map
	// sourceSyncMu serialises source syncs; sourceSyncSt (guarded by
	// sourceSyncStMu) is the last one's status (sources.go).
	sourceSyncMu   sync.Mutex
	sourceSyncStMu sync.Mutex
	sourceSyncSt   *SourceSyncStatus
	// settingsFail: a Settings tab whose attention read fails (tests only,
	// FailSettingsTabForTest; settings_attention.go).
	settingsFail atomic.Pointer[string]
	// sweep: the guarded Keycloak stale-record sweep (usersweep.go).
	sweep *userSweep
	// syncMu: per template id, a *sync.Mutex around its support-file sync
	// (shared by all its instances).
	syncMu sync.Map
	// syncHashes: template dir → tree hash last published there
	// (<data>/template-sync.json); guarded by syncHashMu.
	syncHashMu sync.Mutex
	syncHashes map[string]string
	// lockPoll is how often a queued restart retries the app lock;
	// restartWait how long it tries before giving up (a failed restart
	// op record; the restart stays owed).
	lockPoll    time.Duration
	restartWait time.Duration
	// hostLockWait is how long a host mail op (`hub mail backup` /
	// `restore`) waits for the instance's app lock (0: HostLockWait).
	hostLockWait time.Duration
	// owed: per instance, the strongest effect (reload, restart) a
	// committed change still owes, mirrored in delivered.json "owed"
	// (Init re-queues it); owedSeq counts its updates. Under owedMu,
	// which also serialises every delivered.json write.
	owedMu sync.Mutex
	// envProblems: per instance, the option env values written empty
	// (optionEnvLocked; under envProblemsMu, a leaf lock).
	envProblemsMu sync.Mutex
	envProblems   map[string][]string
	owed          map[string]string
	owedSeq       map[string]int64

	// envDrops: per instance, the stored env overrides the last .env
	// write skipped (envOverrideBlockLocked; under envProblemsMu).
	envDrops map[string][]string

	// bg tracks background lifecycle work (queued restarts) so callers
	// can wait for it.
	bg sync.WaitGroup

	policyWriteMu sync.Mutex
	// pub publishes the documents other services read (publish.go);
	// pubMirror is the Hub's own copy under Kubernetes (nil elsewhere).
	pub       *publish.Tracker
	pubMirror *publish.FileSink
	pubSync   pubSync
	// afterStartPublish runs after Init's start-time republish.
	afterStartPublish func()
	// gatePolicy: the group-gate policy document last written (nil: none
	// yet). My apps and the portal decide from it what group-gate lets
	// a person open (gateOpenLocked, gateDenies).
	gatePolicy atomic.Pointer[policy.Document]
	// mds: the FIDO list signin-keycloak.json's authenticators come from
	// (signin_mds.go; its own leaf lock).
	mds mdsState
	// signInMu serialises Settings → Sign-in writers (signin.go), from
	// their plan to their commit; taken before mu.
	signInMu sync.Mutex
	// signInInv: who has which sign-in method (signin_people.go; its own
	// leaf locks, never held across mu).
	signInInv inventoryCache
	// signInRefresh throttles GET /api/me/signin?refresh=1 (T5).
	signInRefresh refreshThrottle
	// freshRecheckT throttles the forced inventory re-reads before a
	// fresh-auth refusal (freshRecheck: once per 5 s per person).
	freshRecheckT refreshThrottle
	// totpDoc wires the authenticator-app doctor kinds (doctor_totp.go).
	totpDoc totpDoctor
	// kcAccountsDoc: the Keycloak-local accounts check (doctor_kcaccounts.go).
	kcAccountsDoc kcAccountsDoctor
	// totpNames: the doctor's Keycloak user listing, shared and paused
	// (doctor_totp.go).
	totpNames totpNamesCache
	// certActions issues, renews and revokes certificates through enroll
	// (SetCertActions; nil: those actions are 503). Guarded by mu.
	certActions CertActions
	// ownPasswords sets and removes a person's own password
	// (SetOwnPasswords; nil: 503). Guarded by mu.
	ownPasswords OwnPasswords
	// emailVerifier is the directory's side of verifying your own email
	// by code (SetEmailVerifier; nil: 503). Guarded by mu.
	emailVerifier EmailVerifier
	// emailCodes: the pending codes and send counts (emailverify.go; its
	// own leaf lock).
	emailCodes emailCodes
	// signInHelp decides who may act on another person's sign-in
	// (SetSignInHelp; nil: those routes are 503). Guarded by mu.
	signInHelp SignInHelp
	// certCreate: per user, the *sync.Mutex a browser certificate create
	// holds (one create at a time per person).
	certCreate sync.Map
	// certNow is the certificate status clock (nil: time.Now; tests).
	certNow func() time.Time
	// imp: the administrators' impersonations (impersonation.go).
	imp impState
	// signInBetweenPlans (tests only, nil in production) runs in
	// changeSignIn between its two plans, outside mu: a writer that comes
	// in between.
	signInBetweenPlans func()

	driftMu sync.Mutex
	drift   DriftReport
	// runtimeHosts: full hostnames (any domain) routed by each app
	// project's containers (from their Traefik labels), as last seen by
	// Reconcile.
	runtimeHosts map[string][]string
	// runtimeMailWK: per app project, what the Hub's own mail well-known
	// router routes (mailWKRoutes; review N8), as last seen by Reconcile.
	runtimeMailWK map[string]mailWKRoutes
	driftKey      map[string]string
	kick          chan struct{}
	bindRoots     []string // validated OverrideBindRoots

	// ops: each app's last lifecycle operation (mirrors <data>/ops).
	opsMu sync.Mutex
	ops   map[string]OpRecord
	// hostcareOpsChanged wakes RunHostCareOps after an op record changed.
	hostcareOpsChanged chan struct{}
	// hostcareMu serialises host care settings saves; hostcare is host
	// care's memory in this process (hostCareState, hostcare.go).
	hostcareMu sync.Mutex
	hostcare   hostCareState
	// hostsOps: each instance's last hostname change (OpHosts), kept
	// apart from ops (mirrors <data>/ops/<id>.hosts.json).
	hostsOps map[string]OpRecord
	// startHookFailed: a start hook failed during the lifecycle operation
	// holding the instance's lock (composeUp): that operation's success
	// keeps the hook's failure record (cleared when the lock is released).
	startHookFailed map[string]bool
	// heldHook: a hook's failure record held while another operation's
	// record was running (finishOpGuarded), written by finishAsync once
	// that operation ended ok; under opsMu. Each is that operation's
	// (opID): another operation's end never drops or writes it.
	heldHook map[string]heldHookRec
	// opRuns: the stop registry (progress.go) — each running background
	// operation by its record key, with its reporter and cancel; under
	// opRunsMu, a leaf lock. progressNow / progressAfter: the reporter's
	// clock and its throttle timer (nil: time.Now / time.AfterFunc;
	// test-settable — apart from the delivery engine's afterFunc, whose
	// tests count its timers).
	opRunsMu sync.Mutex
	opRuns   map[string]*opRun
	// reasks: the cluster nodes whose revoke re-ask runs in the
	// background (settleRevoked; under opRunsMu).
	reasks        map[string]bool
	progressNow   func() time.Time
	progressAfter func(d time.Duration, f func()) (stop func() bool)
	// testHookStepStart, if set, runs at the end of every Progress.Start
	// (op, step key), without any lock held (tests block a step there).
	testHookStepStart func(op, key string)
	// testHookCommit, if set, runs right before ("before") and right
	// after ("after") an enable's commit gate, and ("enable_failed")
	// before a failed enable closes its gate, no lock held.
	testHookCommit func(id, stage string)
	// testHookAfterCancel, if set, runs in a Stop of a running operation
	// right after its cancel, before the Stop answers (the operation may
	// end meanwhile).
	testHookAfterCancel func(id string)
	// testHookResume, if set, runs in resumeStop before it takes the
	// instance's lock (tests interleave a second request there).
	testHookResume func(id string)
	// testHookResumeUnlocked, if set, runs in a resumed Stop's goroutine
	// after it released the lock and before it ends its record (tests
	// start another operation in that gap).
	testHookResumeUnlocked func(id string)

	// Directory publishing (SetDirectory). lastExpiring is the expiring
	// list last written (guarded by policyWriteMu; nil: not yet known).
	dirState DirectoryState
	attrSync func(ctx context.Context) error
	// freshAuthEnsure re-asserts the fresh-auth Keycloak client in the
	// directory sync loop (freshauth.go); under policyWriteMu like attrSync.
	freshAuthEnsure func(ctx context.Context) error
	// cli is the CLI Keycloak client's verifier and readiness (ssh_cli.go,
	// contract §18.2).
	cli cliClient
	// sshrt is SSH access's derived state (ssh.go; own lock).
	sshrt sshRuntime
	// sshrev guards hub_data/ssh/revoked.json (ssh_revoked.go).
	sshrev revokedStore
	// sshlim are the CLI signing routes' rate limits (ssh_limits.go).
	sshlim sshLimits
	// sshiss guards hub_data/ssh/issued.jsonl (ssh_issued.go).
	sshiss issuedIndex
	// sshhosts are the managed hosts' challenges, nonces and syncs
	// (ssh_hosts.go).
	sshhosts hostRuntime
	// eventsEnsure re-asserts Keycloak's events config with history_days
	// (signin_limits.go: the sync loop and every limits change); under
	// policyWriteMu like attrSync.
	eventsEnsure func(ctx context.Context, days int) error
	// eventsMu serialises ensureEvents (never held with mu across the
	// Keycloak call; mu is taken inside it only to read history_days).
	eventsMu sync.Mutex
	// history is the sign-in history's wiring (signin_history.go).
	history      historyState
	lastExpiring []policy.Expiring
	dirKick      chan struct{}
	// retryKick: a policy pass left something owed (kickPolicyRetry).
	retryKick chan struct{}
	// invKick asks runInventorySync for a sign-in inventory refresh.
	invKick chan struct{}

	// Person-id pools (personids.go, contract §13.16): idRanges = pool →
	// its inclusive id range (templates.PersonIDPools; tests narrow it);
	// poolsAdvanced: AdvancePools ran in this process (once only). Under
	// mu.
	idRanges      map[string][2]int
	poolsAdvanced bool
	// secretsErr: why SecretsDir can't hold credentials (checkSecretsDir
	// in New; nil = usable; immutable after New, F14).
	secretsErr error
	// secretsReconcileErr: the last secrets reconcile failed (under mu;
	// nil = it succeeded): person_secret starts and SecretsUsable refuse
	// (503) until a reconcile succeeds.
	secretsReconcileErr error
	// revokeLockWait: how long a revocation tries for an instance's
	// delivery lock (credentials.go; revokeLockWaitDefault, tests shorten
	// it). credentialCheck: the holder re-check a create asks for (F30;
	// New sets TriggerCredentialCheck; nil: none). Both set before use,
	// never changed.
	revokeLockWait time.Duration
	// lifecycleDeliverWait: how long a lifecycle down waits for the
	// instance's delivery lock (an in-flight revocation hook, H7).
	lifecycleDeliverWait time.Duration
	// testHookAwaitDelivery: called by each awaitDelivery (tests).
	testHookAwaitDelivery func(id string)
	credentialCheck       func()
	// credKick: TriggerCredentialCheck's coalesced request, served by
	// RunCredentialChecks (revoke.go). credCheckErr: the last check's
	// error text (logged once per distinct error; RunCredentialChecks'
	// goroutine only).
	credKick     chan struct{}
	credCheckErr string
	// Mail (mail.go): mailKick is TriggerMailSync's coalesced request,
	// mailState RunMailSync's memory, mailRestarts the shared restarts of
	// core mail, mailClock the mail clock (nil: time.Now).
	mailKick     chan struct{}
	mailState    mailSync
	mailRestarts sharedRestart
	mailClock    func() time.Time
	// mailReconcileHook, when set (tests), runs in reconcileMailPasswords
	// right after the live list is read.
	mailReconcileHook func(user string)
	// mailCoreForTest replaces core.env's mail keys (SetMailCoreForTest).
	mailCoreForTest atomic.Pointer[mailCoreEnv]
	// testHookHolderJudged, if set, runs in CheckCredentialHolders
	// between the judgement and the revocations (tests: a change racing
	// the check).
	testHookHolderJudged func()
	// AI gate files (ai_gatefile.go, ai_credstore.go): aiHealth = the AI
	// client ids the last Keycloak ensure left in place (under mu; nil =
	// unknown: none listed); gateStale = the last gate write failed (the
	// directory sync loop retries); callerDigests = sha256 of each caller
	// secret last encrypted (under policyWriteMu); aiCreds the store.
	// gateBuiltFrom = the fingerprint of the directory membership the
	// published mcp-gate.json was built from (nil: none, or the last
	// write didn't publish; the sync loop's resync check compares it,
	// gate_resync.go).
	aiHealth  map[string]bool
	gateStale atomic.Bool
	// publishStale: the publishSteps of the last policy pass that failed
	// (writePolicy; 0: none) — the directory sync loop retries them.
	publishStale  atomic.Uint32
	gateBuiltFrom atomic.Pointer[string]
	callerDigests map[string]string
	credsOnce     sync.Once
	aiCreds       *aiCredStore
	// confirmStore: the confirmations (confirm.go; in memory, created on
	// first use under confirmOnce).
	confirmOnce  sync.Once
	confirmStore *confirm.Store
	// mints: single flight per (resource, user) of MintCredential
	// (ai_credentials.go, G35).
	mints singleflight.Group
	// Per-instance AI support (ai_instance.go): aiKC the mcp:* scope calls
	// (under mu); aiLocks the per-instance AI locks (waiting); aiErrs each
	// companion's last error, redacted (under aiErrMu, memory only).
	aiKC    AIKeycloak
	aiLocks sync.Map
	// aiHeld: instances whose AI lock a lifecycle operation holds
	// (lifecycleAILock).
	aiHeld  sync.Map
	aiErrMu sync.Mutex
	aiErrs  map[string]string
	// testOverrideWriteErr, if set, fails override writes (tests: the
	// VPN fail-closed path).
	testOverrideWriteErr func(path string) error
	// vpnrt is the VPN providers' memory (vpn_providers.go; own mutex).
	vpnrt *vpnRuntime
	// usage is the usage sampler's cache (usage.go; its own lock).
	usage *usageState
	// aiReapply: per instance, the companions whose last change failed
	// after its state save (under aiErrMu); aiApplying: instances an
	// UpdateInstanceAI is applying (startUp leaves the owed hooks to it).
	aiReapply  map[string]map[string]bool
	aiApplying sync.Map
	// Revocation reconcile (ai_revoke.go, Task 13b): aiReconKick kicks
	// runAIReconcile, aiReconMu serialises passes; aiRevokeErrs the last
	// audited failure per revocation and aiPrunedErrs per Pruned companion
	// (both under aiErrMu, memory only).
	aiReconKick  chan struct{}
	aiReconMu    sync.Mutex
	aiRevokeErrs map[string]string
	aiPrunedErrs map[string]string
	// app_oauth reconcile memory (T27; the records themselves are all in
	// oauth-seen.json): aiOwedRevokeAll — per companion, the unverifiable
	// leavers whose revoke_all failed at the last pass (wording only: the
	// cause stays on disk); aiPendingPasses — per companion and person,
	// passes their Keycloak id lookup failed; aiSeenUnwritten — holders a
	// failed oauth-seen.json write left unrecorded (recorded unverifiable
	// by the next write) and that write's error.
	aiOwedRevokeAll  map[string][]string
	aiPendingPasses  map[string]map[string]int
	aiSeenUnwritten  map[string][]string
	aiSeenWriteError string
	// Keycloak AI clients (ai_clients.go): aiKCMu serialises every pass
	// over the AI clients and mcp:* scopes (the sync loop, a Settings → AI
	// save, applyAIScopes), each reading state after taking it — a leaf
	// lock, only mu (read) inside; aiMasterGen counts master switch
	// changes (under mu: UpdateInstanceAI's commit refuses a plan made
	// before one); aiClientErrs the last logged error per client (under
	// aiKCMu: logged once per distinct text).
	aiKCMu       sync.Mutex
	aiMasterGen  uint64
	aiClientErrs map[string]string
	// aiOwedDrops: mcp:* scopes whose delete failed (under aiKCMu;
	// memory): every client pass retries them while still unwanted.
	aiOwedDrops map[string]bool
	// testHookDeleteBackedUp, if set, runs in a delete right after its
	// backup, before the deleting state is committed (Task 23 fix round 1).
	testHookDeleteBackedUp func(id string)
	// testHookAIBeforeSave, if set, runs in UpdateInstanceAI right before
	// its state commit (tests: a racing policy save).
	testHookAIBeforeSave func()
	// testHookAIAfterSave, if set, runs right after that commit (tests:
	// the flags a crash there would leave).
	testHookAIAfterSave func()
	// testHookInit, if set, is called at Init's stages (tests: order).
	testHookInit func(stage string)
	// testHookApplyRestore, if set, runs at applyRestore's stages
	// ("volumes": after the volume fills); an error fails the restore.
	testHookApplyRestore func(stage string) error
}

// New loads state from cfg.DataDir and prepares the data directories. It
// fails on a corrupt state file rather than starting empty.
func New(cfg Config, rt runtime.Instances, idp IdP) (*Hub, error) {
	if cfg.ProjectHostDir == "" {
		cfg.ProjectHostDir = cfg.ProjectDir
	}
	if cfg.ReconcileInterval <= 0 {
		cfg.ReconcileInterval = time.Minute
	}
	switch {
	case cfg.AppFilesDir == "" && cfg.AppFilesHostDir == "":
		cfg.AppFilesDir = filepath.Join(cfg.ProjectDir, "appfiles")
		cfg.AppFilesHostDir = filepath.Join(cfg.ProjectHostDir, "appfiles")
	case cfg.AppFilesDir == "" || cfg.AppFilesHostDir == "":
		// Fail closed: a guessed daemon path would bind-mount a wrong
		// (Docker-created, root-owned, empty) directory into apps.
		return nil, fmt.Errorf("HUB_APPFILES_DIR and HUB_APPFILES_HOST_DIR must be set together (the data file directory as the Hub and as the Docker daemon see it); unset both for <PROJECT_DIR>/appfiles")
	}
	for _, d := range []string{cfg.DataDir, filepath.Join(cfg.DataDir, "repos"), filepath.Join(cfg.DataDir, "env"), filepath.Join(cfg.DataDir, "overrides"), filepath.Join(cfg.DataDir, "ops")} {
		if err := fsutil.MkdirAll(d, 0755); err != nil {
			return nil, err
		}
	}
	roots, err := ParseBindRoots(cfg.OverrideBindRoots, cfg.ProjectHostDir)
	if err != nil {
		return nil, err
	}
	// Fail closed: an unpinned, env-selected root-capable image (S1).
	if cfg.FixerImage != "" && (!strings.Contains(cfg.FixerImage, "@sha256:") || !docker.PinnedImage(cfg.FixerImage)) {
		return nil, fmt.Errorf("HUB_FIXER_IMAGE %q must be pinned by digest (name@sha256:<64 hex>)", cfg.FixerImage)
	}
	if err := checkMailAPIURL(cfg.MailAPIURL); err != nil {
		return nil, err
	}
	if cfg.MailProviderSlotDir != "" && !filepath.IsAbs(cfg.MailProviderSlotDir) {
		return nil, fmt.Errorf("HUB_MAIL_PROVIDER_SLOT_DIR %q must be an absolute path", cfg.MailProviderSlotDir)
	}
	if cfg.MailSlotDir != "" && !filepath.IsAbs(cfg.MailSlotDir) {
		return nil, fmt.Errorf("HUB_MAIL_SLOT_DIR %q must be an absolute path", cfg.MailSlotDir)
	}
	if cfg.SecretsVolume == "" {
		cfg.SecretsVolume = DefaultSecretsVolume
	}
	if !volumeNameRe.MatchString(cfg.SecretsVolume) {
		return nil, fmt.Errorf("HUB_SECRETS_VOLUME %q is not a volume name", cfg.SecretsVolume)
	}
	h := &Hub{
		vpnrt:                newVPNRuntime(),
		usage:                newUsageState(),
		kinds:                settings.NewRegistry(),
		bindRoots:            roots,
		cfg:                  cfg,
		rt:                   rt,
		idp:                  idp,
		lockPoll:             2 * time.Second,
		restartWait:          20 * time.Minute,
		revokeLockWait:       revokeLockWaitDefault,
		lifecycleDeliverWait: lifecycleDeliverWaitDefault,
		kick:                 make(chan struct{}, 1),
		dirKick:              make(chan struct{}, 1),
		retryKick:            make(chan struct{}, 1),
		invKick:              make(chan struct{}, 1),
		aiReconKick:          make(chan struct{}, 1),
		credKick:             make(chan struct{}, 1),
		mailVoidKick:         make(chan struct{}, 1),
		mailKick:             make(chan struct{}, 1),
		hostcareOpsChanged:   make(chan struct{}, 1),
		driftKey:             map[string]string{},
		afterFunc:            realAfterFunc,
		sleep:                realSleep,
		mountinfo:            func() ([]byte, error) { return os.ReadFile("/proc/self/mountinfo") },
		lookupIP:             defaultLookupIP,
		idRanges:             templates.PersonIDPools,
	}
	h.mds.fetcher = newMDSFetcher(cfg)
	if err := h.initPublish(); err != nil {
		return nil, err
	}
	// A create's holder re-check (F30) is the trigger RunCredentialChecks
	// serves.
	h.credentialCheck = h.TriggerCredentialCheck
	// The secrets volume (F14): unusable = fail closed, the Hub still
	// starts.
	if h.secretsErr = checkSecretsDir(cfg.SecretsDir); h.secretsErr != nil && cfg.SecretsDir != "" {
		log.Printf("ERROR: secrets: %v — per-person passwords are unavailable and apps with them won't start", h.secretsErr)
	}
	// The known list in state.yaml (empty = only the main domain).
	h.domains = knownDomains{h}
	st, err := state.Load(h.statePath())
	if err != nil {
		return nil, err
	}
	h.st = st
	h.noteServersLocked()
	// Shared folders resolve from state (folders.go; P8); a stored folder
	// this configuration refuses stops the start (P24).
	h.folders = hubFolders{h}
	if err := h.checkFoldersAtStart(); err != nil {
		return nil, err
	}
	h.loadOps()
	h.loadSyncHashes()
	h.loadVPNRendered()
	return h, nil
}

// Init removes backup / restore leftovers (SweepBackupLeftovers), clones
// the default source on first run, discovers templates, syncs the git
// sources (Config.SyncSourcesAtStart; fail-safe, sources.go), rolls back
// interrupted restores in the background (RecoverRestores) and seeds the
// group-gate policy file.
func (h *Hub) Init() {
	// Kubernetes: every published object equals the Hub's own copy
	// before anything is served or written (contract §4; a copy written
	// before a stand-by or a crash cut its object update).
	h.RepublishFromCopies()
	if h.afterStartPublish != nil {
		h.afterStartPublish()
	}
	// The sign-in defaults (D1 / D11 / D12) of a state that lacks them,
	// before anything reads them.
	h.ensureSignIn()
	// Break-glass SSH certificates signed while the Hub was down
	// (contract §18.13): into the audit, once.
	if n, bad := h.ImportBreakglass(); n > 0 || bad > 0 {
		log.Printf("ssh: imported %d break-glass certificate record(s), %d malformed line(s) skipped", n, bad)
	}
	// Before anything can start a backup or restore.
	h.SweepBackupLeftovers()
	// The secrets epoch (§11.6) before anything can start or deliver: a
	// core restore voids every credential and advances the person-id
	// pools before any allocation (interrupted restores, folder applies
	// and owed restarts below all start instances).
	h.initStage("secrets")
	if h.cfg.SecretsDir != "" || len(h.st.Credentials) > 0 {
		if _, err := h.reconcileSecrets("start"); err != nil {
			log.Printf("secrets: start-up check: %v", err)
		}
	}
	// No git runs yet: every credential helper copy is a leftover.
	h.sweepGitCredDirs(filepath.Join(h.cfg.DataDir, sourceCredDir), 0)
	h.autoLoadDefaultTemplates()
	h.Discover()
	// What every instance runs, before anything can move it (§11.12: the
	// first start after app updates shipped records it).
	h.recordRevisions()
	// Fresh templates before the first policy write: the policy file the
	// previous run wrote keeps serving meanwhile. A failed pull keeps the
	// checkout as it is (sources.go).
	if h.cfg.SyncSourcesAtStart {
		st := h.syncSources(SyncStartup, StartupSyncTimeout)
		if !st.OK {
			log.Printf("sources: start-up sync incomplete — the previous template versions are kept (see above)")
		}
	}
	// After the final Discover: stored settings of options the templates
	// removed, retyped or rescoped are dropped (audited; P9).
	h.pruneSettings()
	// Companions the templates dropped or changed are switched off and
	// their credentials revoked (G33); the restart is owed (requeueOwed).
	h.pruneAI(false)
	// Interrupted same-instance restores are rolled back (background).
	h.RecoverRestores()
	h.RecoverDBUpgrades()
	h.RecoverUpdates()
	// Held updates that fix advisories: since when (the doctor's delay).
	h.noteUpdates()
	// Interrupted shared-folder applies and undos: their stopped apps are
	// started again with what state.yaml holds (background; never a
	// fixer run, contract §14.3).
	h.RecoverFolderApplies()
	// The header deliveries group-gate serves now: what the first policy
	// write publishes again (P13).
	h.seedHostHeaders()
	// G74: only the files other containers read may be group-readable.
	h.checkDataDirModes()
	// The built-in VPN subnet as wg reports it, before anything renders
	// an allowlist (I7).
	h.wgStatus()
	if err := h.WritePolicy(); err != nil {
		log.Printf("auth-policy: initial group-gate policy write failed: %v", err)
	}
	// vpn.json: wired marketplace providers are stale until their first
	// run (contract §16).
	h.TriggerVPNPublish()
	// Reloads and restarts committed changes still owe (the previous run
	// stopped before applying them): queued again.
	h.initStage("requeue")
	// AI hooks a running instance still owes (a crash between a switch's
	// or the master toggle's commit and the up that runs them): the
	// containers kept running with the old env, so a restart is owed;
	// its start runs the owed revoke_all / on_change (final review I2).
	h.oweAIPendingRestarts()
	if h.engineVerifiedNow() {
		h.requeueOwed()
	} else {
		h.afterEngineVerified("settings: owed reloads and restarts", h.requeueOwed)
	}
	// The mail slot (contract §19.8, §19.9 "Resuming"): a template that
	// changed while the Hub was down holds the provider, the targets
	// file, then an owed void resumes in void mode, never normal first.
	h.checkMailHold()
	h.writeMailTargets()
	if h.engineVerifiedNow() {
		h.resumeMail()
	} else {
		h.afterEngineVerified("mail: resuming an owed void", h.resumeMail)
	}
	// VPN (I2): running labels the rendering narrowed (or that can't be
	// read) restart the instance.
	eng := h.rt
	vpnCheck := func() { h.vpnStartCheck(context.Background(), eng) }
	if h.engineVerifiedNow() {
		h.goBackground(vpnCheck)
	} else {
		h.afterEngineVerified("vpn: running labels against the rendering", vpnCheck)
	}
}

// oweAIPendingRestarts owes a restart to every enabled instance with a
// companion carrying RevokePending or OnChangePending.
func (h *Hub) oweAIPendingRestarts() {
	var ids []string
	h.mu.RLock()
	for _, id := range h.st.Enabled {
		for _, c := range h.st.AIInstances[id].Companions {
			if c.RevokePending || c.OnChangePending {
				ids = append(ids, id)
				break
			}
		}
	}
	h.mu.RUnlock()
	for _, id := range ids {
		log.Printf("ai: %s: AI hooks are still owed: restart queued", id)
		h.setOwed(id, settings.EffectRestart)
	}
}

// initStage calls testHookInit (tests).
func (h *Hub) initStage(stage string) {
	if h.testHookInit != nil {
		h.testHookInit(stage)
	}
}

// Wait blocks until queued background restarts and policy propagation
// have finished.
func (h *Hub) Wait() { h.bg.Wait() }

// WaitTimeout is Wait bounded by d (shutdown: background backups,
// restores and deletes get d to finish); false if they didn't.
func (h *Hub) WaitTimeout(d time.Duration) bool {
	done := make(chan struct{})
	go func() {
		h.bg.Wait()
		close(done)
	}()
	select {
	case <-done:
		return true
	case <-time.After(d):
		return false
	}
}

func (h *Hub) goBackground(fn func()) {
	h.bg.Add(1)
	go func() {
		defer h.bg.Done()
		fn()
	}()
}

// Domain returns the configured base domain.
func (h *Hub) Domain() string { return h.cfg.Domain }

// TimeZone returns Config.TimeZone: the raw TZ value the Hub started with
// ("" = not set), not validated — it may name no zone at all; callers that
// need a usable zone validate it (GET /api/session's time_zone).
func (h *Hub) TimeZone() string { return h.cfg.TimeZone }

func (h *Hub) statePath() string        { return filepath.Join(h.cfg.DataDir, "state.yaml") }
func (h *Hub) policyPath() string       { return filepath.Join(h.cfg.DataDir, "group-gate-policy.json") }
func (h *Hub) attributesPath() string   { return filepath.Join(h.cfg.DataDir, policy.UserAttributesFile) }
func (h *Hub) envPath(id string) string { return filepath.Join(h.cfg.DataDir, "env", id+".env") }
func (h *Hub) overridePath(id string) string {
	return filepath.Join(h.cfg.DataDir, "overrides", id+".override.yml")
}

// userOverridePath is the app's custom override (Expert mode): kept by the
// Hub, outside the template clone, so template syncs never touch it.
func (h *Hub) userOverridePath(id string) string {
	return filepath.Join(h.cfg.DataDir, "overrides", id+".user.yml")
}
func (h *Hub) templatesRoot() string { return filepath.Join(h.cfg.ProjectDir, "templates") }
func projectName(id string) string   { return runtime.ProjectName(id) }

// saveLocked persists state. Caller must hold mu (write).
func (h *Hub) saveLocked() {
	if err := h.st.Save(h.statePath()); err != nil {
		log.Printf("ERROR: save state: %v", err)
	}
}

// ── errors ───────────────────────────────────────────────

// StatusError carries the HTTP status an error should map to.
type StatusError struct {
	Status int
	Err    error
}

func (e *StatusError) Error() string { return e.Err.Error() }
func (e *StatusError) Unwrap() error { return e.Err }

// statusErr is a StatusError of code with the formatted message. An
// argument that is the engine guard's refusal (docker.ErrEngineRefused,
// contract §6) makes it a 503 that still unwraps to the refusal, whatever
// code the call site chose for an engine failure.
func statusErr(code int, format string, args ...interface{}) error {
	err := fmt.Errorf(format, args...)
	for _, a := range args {
		if e, ok := a.(error); ok && (errors.Is(e, docker.ErrEngineRefused) || errors.Is(e, kube.ErrClusterUnverified)) {
			return &StatusError{Status: http.StatusServiceUnavailable, Err: &wrappedErr{msg: err.Error(), err: e}}
		}
	}
	return &StatusError{Status: code, Err: err}
}

// wrappedErr is msg, unwrapping to err.
type wrappedErr struct {
	msg string
	err error
}

func (e *wrappedErr) Error() string { return e.msg }
func (e *wrappedErr) Unwrap() error { return e.err }

// CodedError is a refusal with a machine code (contract §5.1
// X-Portcullis-Error-Code): Error() is Msg, the text the refusal always
// had; the UI words it from Code, never from Msg.
type CodedError struct{ Code, Msg string }

func (e *CodedError) Error() string { return e.Msg }

// codedStatus is a StatusError of status whose error is a CodedError.
func codedStatus(status int, code, format string, a ...any) *StatusError {
	return &StatusError{Status: status, Err: &CodedError{Code: code, Msg: fmt.Sprintf(format, a...)}}
}

// CodeOf is err's refusal code ("" when it has none).
func CodeOf(err error) string {
	var ce *CodedError
	if errors.As(err, &ce) {
		return ce.Code
	}
	return ""
}

// ErrNotFound is returned for unknown template IDs.
var ErrNotFound = &StatusError{Status: http.StatusNotFound, Err: errors.New("not found")}

// Error kind constants for the X-Portcullis-Error-Kind header (Plan 6 Task 1).
const (
	KindFreshAuthRequired = "fresh_auth_required" // freshauth.ErrRequired
	KindInUse             = "in_use"              // ErrInUse: something uses what the change concerns (InUse)
	KindImpersonating     = "impersonating"       // ErrImpersonating; RefuseWhileImpersonated sets it too
	KindLastAdminMethod   = "last_admin_method"   // ErrLastAdminMethod: no administrator could sign in to the Hub afterwards
	KindTypedMismatch     = "typed_mismatch"      // ErrTypedMismatch: "type <check> to confirm" (409)
	// ErrZoneSigningNeedsConfirm: turning DNSSEC signing on would sign a
	// zone other than the domain itself that isn't signed yet, and the
	// request didn't name it in confirm_zone_signing (409; ZoneOf).
	KindZoneSigningNeedsConfirm = "zone_signing_needs_confirm" // = domains.KindZoneSigningNeedsConfirm
)

// ErrImpersonating marks a refusal because the caller is signed in as
// someone else: a fresh-sign-in proof whose ID token carries act or
// pc_imp (freshauth.Result.Impersonated; KindImpersonating, 403).
var ErrImpersonating = errors.New("signed in as someone else")

// ErrZoneSigningNeedsConfirm: see KindZoneSigningNeedsConfirm.
var ErrZoneSigningNeedsConfirm = errors.New("zone signing needs confirmation")

// zoneSigningErr is the service's 409 zone_signing_needs_confirm: its text
// and the (validated) zone it names; it unwraps to
// ErrZoneSigningNeedsConfirm.
type zoneSigningErr struct {
	msg  string
	zone string
}

func (e *zoneSigningErr) Error() string { return e.msg }
func (e *zoneSigningErr) Unwrap() error { return ErrZoneSigningNeedsConfirm }

// ZoneOf is the zone a zone_signing_needs_confirm refusal names ("" for
// any other error).
func ZoneOf(err error) string {
	var z *zoneSigningErr
	if errors.As(err, &z) {
		return z.zone
	}
	return ""
}

// ErrTypedMismatch is a confirmation approval whose typed check doesn't
// match (Plan 8 Task 1).
var ErrTypedMismatch = errors.New("typed check didn't match")

// typedMismatchErr is the 409 "type <check> to confirm" that unwraps to
// ErrTypedMismatch (the text stays exactly that).
func typedMismatchErr(check string) error {
	return &StatusError{Status: http.StatusConflict, Err: &wrappedErr{msg: fmt.Sprintf("type %s to confirm", check), err: ErrTypedMismatch}}
}

// ErrInUse is returned when a resource can't be deleted or changed
// because it's in use (Plan 6 Task 1; Plan 7.0 Task 1: every in-use
// refusal, built by InUse, naming its users).
var ErrInUse = errors.New("in use")

// ErrLastAdminMethod is wrapped by a refusal whose reason is that no
// administrator could sign in to the Hub afterwards (the lockout guard,
// contract §8.1; Plan 7.0 Task 1).
var ErrLastAdminMethod = errors.New("last administrator method")

// InUseRef is one user an in-use refusal names (contract §5.1
// X-Portcullis-Error-By).
type InUseRef struct {
	Kind string `json:"kind"` // instance | core_page | template | grant | host | folder | domain | provider | server | group
	ID   string `json:"id"`
}

// InUseError is an in-use refusal: Msg (the refusal's text, unchanged)
// and its users. It is ErrInUse (errors.Is).
type InUseError struct {
	Msg string
	By  []InUseRef
}

func (e *InUseError) Error() string   { return e.Msg }
func (e *InUseError) Is(t error) bool { return t == ErrInUse }

// InUse is a refusal of status with the formatted text (exactly the
// format's, without ErrInUse's own) naming by as its users.
func InUse(status int, by []InUseRef, format string, a ...any) error {
	return &StatusError{Status: status, Err: &InUseError{Msg: fmt.Sprintf(format, a...), By: by}}
}

// InUseBy is the users err's in-use refusal names (errors.As; nil when
// none, or it names none).
func InUseBy(err error) []InUseRef {
	var e *InUseError
	if !errors.As(err, &e) || len(e.By) == 0 {
		return nil
	}
	return e.By
}

// instanceRefs is ids as instance users, in their order, each once.
func instanceRefs(ids []string) []InUseRef {
	return refsOf("instance", ids)
}

// refsOf is ids as users of kind, in their order, each once.
func refsOf(kind string, ids []string) []InUseRef {
	out := make([]InUseRef, 0, len(ids))
	seen := map[string]bool{}
	for _, id := range ids {
		if !seen[id] {
			seen[id] = true
			out = append(out, InUseRef{Kind: kind, ID: id})
		}
	}
	return out
}

// lastAdminErr is a 409 with the formatted text that unwraps to
// ErrLastAdminMethod (the text stays exactly the format's).
func lastAdminErr(format string, a ...any) error {
	return &StatusError{Status: http.StatusConflict, Err: &wrappedErr{msg: fmt.Sprintf(format, a...), err: ErrLastAdminMethod}}
}

// KindOf returns the error kind for the UI ("" = none, no header). It checks
// errors.Is against the sentinels, never the text (Plan 6 Task 1).
func KindOf(err error) string {
	if err == nil {
		return ""
	}
	switch {
	case errors.Is(err, ErrImpersonating):
		return KindImpersonating
	case errors.Is(err, freshauth.ErrRequired):
		return KindFreshAuthRequired
	case errors.Is(err, ErrInUse):
		return KindInUse
	case errors.Is(err, ErrLastAdminMethod):
		return KindLastAdminMethod
	case errors.Is(err, ErrTypedMismatch):
		return KindTypedMismatch
	case errors.Is(err, ErrZoneSigningNeedsConfirm):
		return KindZoneSigningNeedsConfirm
	default:
		return ""
	}
}

// ── catalog ──────────────────────────────────────────────

// coreCheckoutBindLocked: t binds (any mode) an absolute host path at,
// inside or above the core checkout's host path (ProjectHostDir, the
// --project-directory every compose run uses): the template could read
// or rewrite core's files. Folded paths count too (pathsNear).
func (h *Hub) coreCheckoutBindLocked(t *templates.Template) (templates.BindSource, bool) {
	core := h.cfg.ProjectHostDir
	if core == "" || !strings.HasPrefix(core, "/") {
		return templates.BindSource{}, false
	}
	core = path.Clean(core)
	for _, b := range templates.AbsoluteBindSources(t.ReadCompose()) {
		if pathsNear(path.Clean(b.Source), core) {
			return b, true
		}
	}
	return templates.BindSource{}, false
}

// Discover rebuilds the template catalog from the configured sources.
//
// Loading parses every manifest and compose file and renders each
// template's notes (superlinear Markdown, bounded by ValidateManifest):
// that runs without h.mu, from a snapshot of the sources, so a large
// source never stalls the API. Discover calls are serialized
// (discoverMu), so the catalog swapped in is always the latest load.
func (h *Hub) Discover() {
	h.discoverMu.Lock()
	defer h.discoverMu.Unlock()
	h.mu.RLock()
	sources := append([]state.Source(nil), h.st.Sources...)
	domain, kinds := h.cfg.Domain, h.kinds
	keptState := maps.Clone(h.st.KeptTemplates)
	h.mu.RUnlock()
	var ts []templates.Template
	for _, src := range sources {
		if src.Path != "" {
			ts = append(ts, templates.Discover(src.Path, src.Name, domain, kinds)...)
		}
	}
	keptViews := h.loadKept(keptState, domain, kinds)
	h.mu.Lock()
	defer h.mu.Unlock()
	h.keptViews = keptViews
	h.allTemplates = append([]templates.Template(nil), ts...)
	h.templateIDs = map[string]bool{}
	for _, t := range ts {
		h.templateIDs[t.ID] = true
	}
	// The first source wins on duplicate IDs: two templates with the same
	// ID would share a compose project, env file and policy keys.
	seen := map[string]bool{}
	var uniq []templates.Template
	for _, t := range ts {
		if seen[t.ID] {
			log.Printf("Skipping template %s from source %s: ID already provided by another source", t.ID, t.Source)
			continue
		}
		if sub := coreSubdomain(t.Subdomains); sub != "" {
			log.Printf("Skipping template %s: it routes core subdomain %q", t.ID, sub)
			continue
		}
		if b, ok := h.coreCheckoutBindLocked(&t); ok {
			log.Printf("Skipping template %s: service %s binds %s, at, inside or above the core checkout (%s)", t.ID, b.Service, b.Source, h.cfg.ProjectHostDir)
			continue
		}
		if e, ok := h.st.Instances[t.ID]; ok && e.Template != t.ID {
			log.Printf("Skipping template %s: its id is already an instance of %s", t.ID, e.Template)
			continue
		}
		seen[t.ID] = true
		uniq = append(uniq, t)
	}
	// A template whose default names (project, volumes, groups, Keycloak
	// clients) an existing instance of another template already derives
	// would share them: the instance was there first.
	// Two templates' default instances may not share a volume or a Traefik
	// name (defaultClaims): enabled ones claim first, then those whose
	// default instance has any other state (settings, policies, ops
	// record, …) — a disabled installed app keeps its names against a
	// newcomer —, then source order.
	tier := map[string]int{}
	for _, t := range uniq {
		tier[t.ID] = h.claimTierLocked(t.ID)
	}
	sort.SliceStable(uniq, func(i, j int) bool { return tier[uniq[i].ID] > tier[uniq[j].ID] })
	// byID points into uniq: build it only after the sort, which moves the
	// elements (pointers taken before would name the wrong templates).
	byID := map[string]*templates.Template{}
	for i := range uniq {
		byID[uniq[i].ID] = &uniq[i]
	}
	claimed := map[string]string{}
	kept := make([]templates.Template, 0, len(uniq))
	for _, t := range uniq {
		if c := h.claimCollision(&t, byID); c != "" {
			log.Printf("Skipping template %s: its default instance would use the %s", t.ID, c)
			continue
		}
		cs := defaultClaims(&t)
		if c, who := firstClaimed(cs, claimed); who != "" {
			kind, name, _ := strings.Cut(c, "\x00")
			log.Printf("Skipping template %s: its default instance would use the %s %s of the default instance of %s", t.ID, kind, name, who)
			continue
		}
		for _, c := range cs {
			claimed[c] = t.ID
		}
		kept = append(kept, t)
	}
	uniq = kept
	templates.Sort(uniq)
	h.templates = uniq
	h.catalogGen++
	h.rebuildLocked()
	for _, id := range h.st.Enabled {
		if h.findLocked(id) == nil {
			log.Printf("WARNING: enabled app %s has no (valid) template any more — its containers keep running; disable it to stop them", id)
		}
	}
	if h.refreshPublishedLocked() {
		h.saveLocked()
	}
}

// claimTierLocked ranks a template's default instance for Discover's
// claims: 2 enabled, 1 any other state in state.yaml or an ops record
// (not a finished delete's), 0 none (a newcomer). Caller must hold mu.
func (h *Hub) claimTierLocked(id string) int {
	if h.st.IsEnabled(id) {
		return 2
	}
	_, a := h.st.Settings[id]
	_, c := h.st.Published[id]
	_, d := h.st.PublicAccess[id]
	_, e := h.st.PublicMode[id]
	_, f := h.st.PublicTokens[id]
	_, g := h.st.SignInMode[id]
	_, i := h.st.Instances[id]
	h.opsMu.Lock()
	r, o := h.ops[id]
	h.opsMu.Unlock()
	// A finished delete's record is no state: the instance is gone.
	o = o && !deletedRecord(r)
	if a || c || d || e || f || g || i || o {
		return 1
	}
	return 0
}

// snapshot captures what an enabled instance publishes to group-gate (v6).
// Caller must hold mu.
func (h *Hub) snapshot(t *templates.Template) state.PublishedApp {
	a := t.Manifest.Auth
	acc := h.accessLocked(t)
	users, admins := h.instanceGroupsLocked(t)
	p := state.PublishedApp{
		Hosts:           slices.Sorted(maps.Values(t.Hosts)),
		GroupAccess:     acc.groupAccess(t),
		NativeLoginOnly: acc.SignIn == SignInNative,
		AccessGroup:     users,
		AdminGroup:      admins,
		AdminPaths:      append([]string(nil), a.AdminPaths...),
	}
	n := t.NamesFor(t.ID)
	p.Traefik = append([]string(nil), n.Traefik...)
	p.Volumes = slices.Sorted(maps.Values(n.Volumes))
	p.Clients = append([]string(nil), n.Clients...)
	for _, name := range headerNames(&t.Manifest) {
		if sfx := headerSuffix(name); !slices.Contains(p.HeaderSuffixes, sfx) {
			p.HeaderSuffixes = append(p.HeaderSuffixes, sfx)
		}
	}
	slices.Sort(p.HeaderSuffixes)
	if acc.Capability.Templates {
		p.SignInTemplate = h.st.Instances[t.ID].SignInTemplate
	}
	if acc.Capability.Enforcement == policy.EnforceAtLogin {
		p.SignInClients = signInClientIDs(t)
	}
	if pub := h.publicLocked(t, t.Public); pub.Active() {
		p.PublicHosts = slices.Sorted(slices.Values(t.Public.Hosts))
		p.Public = publicEntry(&t.Manifest, pub.Published)
	}
	return p
}

// refreshPublishedLocked brings state.Published in line with the catalog:
// enabled apps whose template loads get a fresh snapshot, apps that are no
// longer enabled lose theirs, and enabled apps whose template is missing
// keep their last known one. Returns whether anything changed. Caller must
// hold mu (write).
func (h *Hub) refreshPublishedLocked() bool {
	changed := false
	for id := range h.st.Published {
		if !h.st.IsEnabled(id) {
			delete(h.st.Published, id)
			changed = true
		}
	}
	for _, id := range h.st.Enabled {
		t := h.findLocked(id)
		if t == nil {
			continue
		}
		snap := h.snapshot(t)
		if old, ok := h.st.Published[id]; !ok || !reflect.DeepEqual(old, snap) {
			h.st.Published[id] = snap
			changed = true
		}
	}
	return changed
}

// findLocked returns a pointer into the instance views (by instance id;
// a template id names its default instance). Caller must hold mu.
func (h *Hub) findLocked(id string) *templates.Template {
	for i := range h.instances {
		if h.instances[i].ID == id {
			return &h.instances[i]
		}
	}
	return nil
}

// Template returns a copy of an instance's view (nil if unknown).
func (h *Hub) Template(id string) *templates.Template {
	h.mu.RLock()
	defer h.mu.RUnlock()
	if t := h.findLocked(id); t != nil {
		c := *t
		return &c
	}
	return nil
}

// Templates returns a copy of the catalog (never nil: an empty catalog is
// GET /api/templates's [], contract §11.7).
func (h *Hub) Templates() []templates.Template {
	h.mu.RLock()
	ts := append([]templates.Template{}, h.templates...)
	h.mu.RUnlock()
	// Under podman and kubernetes, each with its runtime verdict
	// (contract §11.10).
	return h.withCompat(ts)
}

// CatalogTemplate returns a copy of template id's catalog entry (its
// default view, no runtime verdict) and whether it exists: the catalog
// asset routes' lookup (contract §11.7).
func (h *Hub) CatalogTemplate(id string) (templates.Template, bool) {
	h.mu.RLock()
	defer h.mu.RUnlock()
	for i := range h.templates {
		if h.templates[i].ID == id {
			return h.templates[i], true
		}
	}
	return templates.Template{}, false
}

// Sources returns a copy of the configured sources.
func (h *Hub) Sources() []state.Source {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return append([]state.Source(nil), h.st.Sources...)
}

// Counts summarises the catalog for /api/status.
func (h *Hub) Counts() (templates, enabled, sources int) {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return len(h.templates), len(h.st.Enabled), len(h.st.Sources)
}

// IsEnabled reports whether id is enabled.
func (h *Hub) IsEnabled(id string) bool {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.st.IsEnabled(id)
}

// ── group-gate policy file ───────────────────────────────

// WritePolicy regenerates, in this order, signin-keycloak.json
// (signin_publish.go), group-gate-policy.json, user-attributes.json and
// portal-apps.json from current state, and in the same pass mcp-gate.json
// and the caller secrets of mcp-credentials.json (ai_gatefile.go). Takes
// mu itself — callers must NOT hold it.
//
// Every document is attempted on its own: a failed publish never skips
// a later one (each may be the one that narrows access — a removed
// member leaves mcp-gate.json even while group-gate's file can't be
// written). The errors come back joined, and each failed step is marked
// in publishStale for the directory sync loop's retry.
func (h *Hub) WritePolicy() error {
	_, err := h.writePolicy()
	return err
}

// writePolicy is WritePolicy; attrs: user-attributes.json was written
// (or removed) — false when the directory failed and the file was kept.
func (h *Hub) writePolicy() (attrsWritten bool, retErr error) {
	// Serialise snapshot → rename so an older snapshot can never overwrite a
	// newer one (a stale file could drop groups and fail open).
	h.policyWriteMu.Lock()
	defer h.policyWriteMu.Unlock()
	// Directory state first: it is network I/O, never under h.mu.
	// One directory read, never under mu (G47): the policy file and the
	// gate file are built from the same snapshot.
	dr := h.directoryState()
	expiring, attrs, keepAttrs := dr.expiring, dr.attrs, dr.keepAttrs
	// The passkey trust list (reads the extra-authenticators file: before mu).
	trust, mdsDoc := h.signInTrust()
	h.driftMu.Lock()
	runtime := make(map[string][]string, len(h.runtimeHosts))
	for id, hosts := range h.runtimeHosts {
		runtime[id] = hosts
	}
	mailWK := maps.Clone(h.runtimeMailWK)
	h.driftMu.Unlock()

	h.mu.RLock()
	mainDomain := h.cfg.Domain
	coreHosts := policy.CoreHosts(mainDomain)
	enrolled := h.enrolledLocked()
	extraDomains := make([]string, 0, len(enrolled))
	for _, d := range enrolled {
		extraDomains = append(extraDomains, d.Name)
	}
	apps := make([]policy.App, 0, len(h.instances))
	covered := map[string]bool{}
	for i := range h.instances {
		t := &h.instances[i]
		if !t.Enabled {
			continue
		}
		covered[t.ID] = true
		// Router-less instances (contract §3, §4): publish no hosts, groups
		// or template. They have no routers, so no hostnames, and get no
		// Keycloak client or access role.
		if t.Manifest.Routerless() {
			// The wired mail provider's read-only admin view (contract
			// §19.13): full administrators only, with the Hub's own
			// sign-in template, while its router is rendered (normal mode).
			if mb := t.Manifest.Mail; mb != nil && mb.AdminView != nil && h.mailModeLocked(t.ID) == mailNormal {
				host := h.mailAdminHost()
				apps = append(apps, policy.App{ID: t.ID, Enabled: true, Hosts: hostSet([]string{host}, coreHosts),
					GroupAccess: true, AccessGroup: lldap.AdminGroup, Template: h.st.SignIn.Core["hub"]})
			}
			continue
		}
		users, admins := h.instanceGroupsLocked(t)
		acc := h.accessLocked(t)
		app := policy.App{
			ID:          t.ID,
			Enabled:     true,
			Hosts:       hostSet(slices.Collect(maps.Values(t.Hosts)), coreHosts),
			GroupAccess: acc.groupAccess(t),
			AccessGroup: users,
			AdminGroup:  admins,
			AdminPaths:  t.Manifest.Auth.AdminPaths,
		}
		if acc.Capability.Templates {
			app.Template = h.st.Instances[t.ID].SignInTemplate
		}
		if pub := h.publicLocked(t, t.Public); pub.Active() {
			app.PublicHosts, app.Public = hostSet(t.Public.Hosts, coreHosts), publicEntry(&t.Manifest, pub.Published)
		}
		apps = append(apps, app)
	}
	for _, id := range h.st.Enabled {
		if covered[id] {
			continue
		}
		covered[id] = true
		// A snapshot without a (non-core) host is unknown config: it would
		// publish nothing for the hosts the containers still route, so it
		// falls through to the deny path below (fail closed).
		snap, ok := h.st.Published[id]
		var snapHosts map[string]string
		if ok {
			snapHosts = hostSet(snap.Hosts, coreHosts)
		}
		if len(snapHosts) > 0 {
			log.Printf("auth-policy: WARNING: template for enabled app %s is missing — still enforcing its last known config (hosts %v)", id, snap.Hosts)
			apps = append(apps, policy.App{
				ID:          id,
				Enabled:     true,
				Hosts:       snapHosts,
				GroupAccess: snap.GroupAccess,
				AccessGroup: snap.AccessGroup,
				AdminGroup:  snap.AdminGroup,
				AdminPaths:  snap.AdminPaths,
				// The containers keep the public router they were started
				// with: keep showing it.
				PublicHosts: hostSet(snap.PublicHosts, coreHosts),
				Public:      snap.Public,
				Template:    snap.SignInTemplate,
			})
			continue
		} else if ok {
			log.Printf("auth-policy: WARNING: template for enabled app %s is missing and its last known config has no hostnames — treating it as unknown (deny)", id)
		}
		// No config: its running hosts are denied by the loop below.
		if len(hostSet(runtime[id], coreHosts)) == 0 {
			log.Printf("auth-policy: WARNING: enabled app %s has neither a template nor a last known config, and no routed hosts are known yet — cannot publish a deny entry", id)
		}
	}
	// Every host a running app project routes that no known config claims
	// is denied (any domain): projects that are not enabled (drift), but
	// also enabled ones whose containers still route hosts outside their
	// config — old hostnames after a SetHosts whose restart failed, hosts
	// outside a missing template's snapshot. Build skips claimed hosts.
	// The Hub's own mail well-known router (portcullis-mail-wellknown,
	// contract §5: core-owned, no group-gate) is known config, never
	// denied as unknown — exactly its hosts (mailWellknownExemptLocked).
	exempt := h.mailWellknownExemptLocked(mailWK)
	for id, rh := range runtime {
		if ex := exempt[id]; len(ex) > 0 {
			rh = slices.DeleteFunc(slices.Clone(rh), func(x string) bool { return ex[strings.ToLower(x)] })
		}
		if hosts := hostSet(rh, coreHosts); len(hosts) > 0 {
			apps = append(apps, policy.App{ID: id, Enabled: true, Deny: true, Hosts: hosts})
		}
	}
	doc := policy.Build(policy.BuildInput{
		Apps: apps, Default: h.st.SignIn.Default, Core: maps.Clone(h.st.SignIn.Core),
		Templates: h.publishedTemplatesLocked(), Methods: h.methodsOnLocked(),
		People: h.peopleMethodsLocked(), AddStronger: h.st.SignIn.AddStronger,
		MainDomain: mainDomain, ExtraDomains: extraDomains,
	})
	doc.Expiring = expiring
	doc.VPN = h.vpnPolicyLocked()
	kcSignIn := h.keycloakSignInLocked()
	kcSignIn.Authenticators, kcSignIn.MDS = trust, mdsDoc
	kcSignIn.AppHosts = appHosts(apps, doc.Core)
	portal := h.portalWithLocked(&doc)
	// The header deliveries (§4.1 hosts): enabled instances with a view,
	// on the hosts their routers gate now.
	hosts, suppress := h.publishedHostHeadersLocked()
	// impersonation.json follows every instance or client change (D37,
	// F30): built here, under mu, from the same clients; published after
	// mu is released (a newer snapshot always wins).
	impSnap := h.impSnapLocked()
	h.mu.RUnlock()
	impErr := h.publishImp(impSnap)
	// The Keycloak extension's file first (contract §8.1): a sign-in
	// change reaches the native-OIDC logins before group-gate's file. A
	// failed write never skips group-gate's file: both are attempted and
	// their errors joined (each reader keeps failing closed on its own).
	kcErr := h.publishKeycloakSignIn(kcSignIn)
	policyErr := h.publishPolicyDoc(doc)
	if policyErr == nil {
		h.gatePolicy.Store(&doc)
		h.lastExpiring = expiring
	}
	// A failed policy publish (too large, a write error, a sink that is
	// down) never holds back the documents below: group-gate keeps
	// enforcing the last good file, nothing of this policy is kept as
	// published, and the retry is owed (stepPolicy). The gate pass in
	// particular must still run — it is what narrows mcp-gate.json when a
	// member leaves.
	var stale publishSteps
	stale.mark(stepImpersonation, impErr)
	stale.mark(stepSignIn, kcErr)
	stale.mark(stepPolicy, policyErr)
	errs := []error{kcErr, impErr, policyErr}
	var attrsErr error
	switch {
	case keepAttrs:
		// The directory's fields and users stay as published; the hosts
		// section (header deliveries, from their own snapshots) follows,
		// so a demotion still reaches group-gate. No readable v2 file:
		// kept as it is.
		attrsWritten, attrsErr = h.replaceAttrHosts(hosts, suppress)
	case attrs == nil && len(hosts) == 0 && len(suppress) == 0:
		attrsWritten = true
		attrsErr = h.unpublish(publish.UserAttributes)
	default:
		out := policy.BuildUserAttributes(nil, nil, nil)
		if attrs != nil {
			out = *attrs
		}
		out.Hosts = policy.BuildHosts(hosts)
		policy.SuppressFieldHeaders(&out, suppress)
		attrsErr = h.publishUserAttributes(out)
		attrsWritten = attrsErr == nil
	}
	stale.mark(stepAttrs, attrsErr)
	// The landing portal's app list (contract §10) changes exactly when
	// the policy does: enable, disable, template sync.
	portalErr := h.publishPortal(portal)
	stale.mark(stepPortal, portalErr)
	// The gate files follow in the same pass (contract §15.4), whatever
	// failed above. A membership that came with an error is never used:
	// the gate keeps the last file's populations (gateStale).
	m := dr.m
	if dr.mErr != nil {
		m = nil
	}
	gateRetry, gateErr := h.writeGateFiles(m, dr.mErr)
	if gateRetry {
		stale |= stepGate
	}
	errs = append(errs, attrsErr, portalErr, gateErr)
	// Leavers' credentials are marked revoking in this same pass, from
	// this snapshot (§15.5; no hook here: the AI reconcile loop revokes).
	if m != nil {
		h.markLeavers(m)
	}
	h.publishStale.Store(uint32(stale))
	if stale != 0 || h.gateStale.Load() {
		h.kickPolicyRetry()
	}
	return attrsWritten, errors.Join(errs...)
}

// publishPolicyDoc encodes and publishes group-gate's policy file.
func (h *Hub) publishPolicyDoc(doc policy.Document) error {
	pb, err := policy.Encode(doc)
	if err != nil {
		return err
	}
	return h.publish(publish.GroupGatePolicy, pb)
}

// publishSteps: the documents of one policy pass whose publish failed
// and is retried (Hub.publishStale; the directory sync loop retries
// after policyRetryInterval while any is set).
type publishSteps uint32

const (
	stepImpersonation publishSteps = 1 << iota
	stepSignIn
	stepPolicy
	stepAttrs
	stepPortal
	stepGate
)

// mark sets step when err is a failure a retry may fix. A document over
// its size cap (publish.ErrTooLarge) is persistent until it shrinks: the
// doctor names it (published_doc_too_large) and the next change writes
// it again, so it isn't retried every minute.
func (s *publishSteps) mark(step publishSteps, err error) {
	if err != nil && !errors.Is(err, publish.ErrTooLarge) {
		*s |= step
	}
}

// policyFailure is a WritePolicy error without errGateDirectory (a gate
// file kept because the directory failed: gateStale, the sync loop
// retries it): nil when that was the only failure. errors.Is on the
// joined error would also hide every other step's failure.
func policyFailure(err error) error {
	if err == nil || err == errGateDirectory {
		return nil
	}
	if j, ok := err.(interface{ Unwrap() []error }); ok {
		var rest []error
		for _, e := range j.Unwrap() {
			if e = policyFailure(e); e != nil {
				rest = append(rest, e)
			}
		}
		return errors.Join(rest...)
	}
	return err
}

// hostSet is the policy.App host set of hosts (normalised), core hosts
// left out: they come from group-gate-map.conf (contract §4).
// Invalid hostnames (contract §4 key shape) are dropped and logged: group-gate
// would deny the whole file on such a key.
func hostSet(hosts []string, core map[string]bool) map[string]string {
	out := make(map[string]string, len(hosts))
	for _, host := range hosts {
		n := NormalizeHost(host)
		switch {
		case core[n]:
		case !templates.ValidHostname(n):
			log.Printf("auth-policy: %q is not a valid hostname — not published", host)
		default:
			out[n] = n
		}
	}
	return out
}

func coreSubdomain(subs []string) string {
	coreSubs := policy.CoreSubdomains()
	for _, s := range subs {
		if coreSubs[s] {
			return s
		}
	}
	return ""
}

func (h *Hub) writePolicyLogged() {
	if err := h.WritePolicy(); err != nil {
		log.Printf("auth-policy: group-gate policy write failed: %v", err)
	}
}
