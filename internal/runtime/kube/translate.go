// Package kube is the Kubernetes backend of runtime.Instances: a pure
// compose → Kubernetes translator (translate.go, golden-tested), the
// apply/status/exec/delivery backend over client-go, helper pods, the
// exposure objects (IngressRoutes, Middlewares, NetworkPolicies) and the
// cluster guard.
package kube

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math"
	"net/netip"
	"path"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/compose-spec/compose-go/v2/types"
	appsv1 "k8s.io/api/apps/v1"
	batchv1 "k8s.io/api/batch/v1"
	corev1 "k8s.io/api/core/v1"
	"k8s.io/apimachinery/pkg/api/resource"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/util/intstr"
	"k8s.io/apimachinery/pkg/util/validation"

	"github.com/portcullis/hub/internal/runtime"
	"github.com/portcullis/hub/internal/templates"
)

// ErrRefused is a translation that can't be represented: nothing is
// applied for the instance.
type ErrRefused struct{ Reason string }

func (e *ErrRefused) Error() string { return e.Reason }

func refused(format string, a ...any) error { return &ErrRefused{Reason: fmt.Sprintf(format, a...)} }

// MaxObject is the API's object size limit (etcd's request limit).
const MaxObject = 1 << 20

// Settings are the cluster facts the translation needs (core.env).
type Settings struct {
	PodCIDR, ServiceCIDR string
	TraefikServiceIP     string
	WGEdgeServiceIP      string
	Domain               string
	CorePorts            []int
	LocalNetworks        []string
	// NodeAddresses are the node IPs (PORTCULLIS_KUBE_NODE_ADDRESSES):
	// egress excludes them but for 80/443; APIAddresses the API server's
	// (PORTCULLIS_KUBE_API_ENDPOINTS' addresses), excluded too.
	NodeAddresses []string
	APIAddresses  []string
	// HA is HUB_HA=on (contract §20.1 "HA mode"): every app pod gets the
	// not-ready and unreachable tolerations at HATolerationSeconds.
	HA bool
	// TraefikPeer is Traefik as a NetworkPolicy peer of the routed ports
	// (the admission params' traefik value, HUB_TRAEFIK_PEER); the zero
	// value is DefaultTraefikPeer(HA, core namespace).
	TraefikPeer Peer
}

// AppFile is a data file (§13.7) bound into the instance: its name, the
// data file's bytes and its secrets file's (nil: none).
type AppFile struct {
	// Name is the data file's name, FileName its file (<name>.json or
	// <name>.tsv; "" = <name>.json).
	Name, FileName string
	Data           []byte
	Secrets        []byte
	// Rev is the delivery revision (the objects' .rev key).
	Rev string
}

// Input is one instance's translation input.
type Input struct {
	Instance, Template, Namespace string
	Model                         *types.Project
	// Digests: image reference → name@sha256:… (unresolved = refused).
	Digests map[string]string
	// TemplateFiles: path relative to the template directory → content
	// (the files compose binds from ./templates/<template>/).
	TemplateFiles map[string][]byte
	// AppFiles: a bind source (as in the model) → its data file.
	AppFiles map[string]AppFile
	// PersonSecrets: person_secret option key → <user>.nt → content.
	PersonSecrets map[string]map[string][]byte
	// LanOnly: published ports (manifest lan_only).
	LanOnly   map[int]bool
	BindRoots []string
	// HubImage is HUB_SELF_IMAGE (portcullis-bin, helpers).
	HubImage string
	// VPNSlot / IngressService: a wired VPN provider's slot and the
	// service whose pod is its ingress.
	VPNSlot        *int
	IngressService string
	Settings       Settings
	// Jobs are the instance's one-off jobs (manifest jobs and
	// service_completed_successfully targets).
	Jobs map[string]bool
	// CompanionPorts: AI companion service → the ports mcp-gate calls
	// (§3.2); CoreNamespace is PORTCULLIS_NAMESPACE ("" = portcullis).
	CompanionPorts map[string][]int
	CoreNamespace  string
	// Companions are the rendered AI companions: each gets a ClusterIP
	// Service named its gate alias (what mcp-gate's upstream names) and
	// its port joins CompanionPorts.
	Companions []Companion
	// EdgeNamespace is where the instance's IngressRoutes and Middlewares
	// go ("" = portcullis-edge).
	EdgeNamespace string
	// VPNOnly: the instance is VPN-only (its routes carry
	// portcullis.io/reach: vpn; the admission policy keeps them off
	// websecure).
	VPNOnly bool
	// Availability is the instance's priority and Runs on choice
	// (contract §20.6; nil = normal / anywhere).
	Availability *runtime.Availability
}

// Companion is a rendered AI companion: its compose service, gate alias
// (portcullis-mcp-<instance>--<companion>) and port.
type Companion struct {
	Service, Alias string
	Port           int
}

// WaitKind is what Up waits for after a step.
type WaitKind int

const (
	WaitNone WaitKind = iota
	WaitReady
	WaitComplete
)

// Step is objects applied together, then waited for.
type Step struct {
	Objects []*unstructured.Unstructured
	Wait    WaitKind
}

// Plan is an instance's objects in apply order.
type Plan struct {
	Steps []Step
	// Services: compose service → its workload object name (the pod's
	// owner), the containers it runs (the service first).
	Services map[string]string
	// Aliases: network alias (or container_name) → its ClusterIP
	// Service, in the first step; every workload gets hostAliases with
	// their allocated clusterIPs (HostAliases).
	Aliases map[string]string
}

// MaxAliases bounds an instance's aliases (hostAliases entries per pod).
const MaxAliases = 16

// Objects are every object of p, in order.
func (p Plan) Objects() []*unstructured.Unstructured {
	var out []*unstructured.Unstructured
	for _, s := range p.Steps {
		out = append(out, s.Objects...)
	}
	return out
}

// Translate translates in into a Plan, or refuses (*ErrRefused).
func Translate(in Input) (Plan, error) {
	t := &translator{in: in, names: map[string]string{}, done: map[string]bool{}}
	p, err := t.run()
	if err != nil {
		return p, err
	}
	for _, o := range p.Objects() {
		markOwned(o)
	}
	return p, nil
}

// ownedKinds are the apps namespace's kinds core's admission lets a
// non-CLI identity update or delete only when owner=hub (the
// default-deny NetworkPolicy and core's objects are owner=core).
var ownedKinds = map[string]bool{"Service": true, "Secret": true, "NetworkPolicy": true, "PersistentVolumeClaim": true}

// markOwned labels o portcullis.io/owner: hub when it's one of
// ownedKinds (the edge objects carry it already).
func markOwned(o *unstructured.Unstructured) {
	if !ownedKinds[o.GetKind()] {
		return
	}
	l := o.GetLabels()
	if l == nil {
		l = map[string]string{}
	}
	l[LabelOwner] = OwnerHub
	o.SetLabels(l)
}

type translator struct {
	in    Input
	names map[string]string // object name → the compose name it came from
	done  map[string]bool   // shared objects already made
	// shared objects (secrets, config maps, PVCs), in order.
	shared   []*unstructured.Unstructured
	tplCM    string
	tplItems map[string]string // template path → ConfigMap key
	// rootPVCs: PVC → the root one-shot job mounting it (a root job
	// never owns a volume: a non-root service must).
	rootPVCs map[string]string
	// place is the instance's priority, affinity and tolerations.
	place placement
}

func (t *translator) claim(kind, name, from string) error {
	k := kind + "/" + name
	if prev, ok := t.names[k]; ok && prev != from {
		return refused("%s and %s give the same object name %s", prev, from, name)
	}
	t.names[k] = from
	return nil
}

func (t *translator) labels(service string) map[string]string {
	l := map[string]string{LabelInstance: t.in.Instance}
	if service != "" {
		l[LabelService] = service
	}
	return l
}

func meta(name, ns string, labels map[string]string) metav1.ObjectMeta {
	return metav1.ObjectMeta{Name: name, Namespace: ns, Labels: labels}
}

func (t *translator) run() (Plan, error) {
	m := t.in.Model
	if m == nil {
		return Plan{}, refused("%s: no compose model", t.in.Instance)
	}
	// RuntimeCompat's rules first: the translator refuses exactly what
	// it refuses (TestTranslatorRefusesWhatCompatRefuses).
	if err := t.compat(); err != nil {
		return Plan{}, err
	}
	pl, err := place(t.in)
	if err != nil {
		return Plan{}, err
	}
	t.place = pl
	names := slices.Sorted(func(yield func(string) bool) {
		for n := range m.Services {
			if !yield(n) {
				return
			}
		}
	})
	// Pods: a service with network_mode service:<x> is a container in
	// <x>'s pod.
	podOf := map[string]string{}
	for _, n := range names {
		podOf[n] = n
		if x, ok := strings.CutPrefix(m.Services[n].NetworkMode, types.NetworkModeServicePrefix); ok {
			if _, exists := m.Services[x]; !exists {
				return Plan{}, refused("service %s shares the network of %s, which isn't a service", n, x)
			}
			podOf[n] = x
		}
	}
	for _, n := range names {
		if podOf[podOf[n]] != podOf[n] {
			return Plan{}, refused("service %s shares the network of %s, which shares another's", n, podOf[n])
		}
	}
	for _, n := range names {
		if podOf[n] != n {
			continue
		}
		if err := t.claim("workload", ObjectName(t.in.Instance, n), "service "+n); err != nil {
			return Plan{}, err
		}
	}
	if err := t.envSecret(); err != nil {
		return Plan{}, err
	}
	if err := t.templateFiles(); err != nil {
		return Plan{}, err
	}
	workloads := map[string]*unstructured.Unstructured{}
	var services []*unstructured.Unstructured
	for _, n := range names {
		if podOf[n] != n {
			continue
		}
		var members []string
		for _, o := range names {
			if o != n && podOf[o] == n {
				members = append(members, o)
			}
		}
		w, err := t.workload(n, members)
		if err != nil {
			return Plan{}, err
		}
		workloads[n] = w
		svcs, err := t.servicePorts(n, append([]string{n}, members...))
		if err != nil {
			return Plan{}, err
		}
		services = append(services, svcs...)
	}
	for _, o := range append(append([]*unstructured.Unstructured{}, t.shared...), services...) {
		if err := checkSize(o); err != nil {
			return Plan{}, err
		}
	}
	for _, w := range workloads {
		if err := checkSize(w); err != nil {
			return Plan{}, err
		}
	}
	// Exposure: IngressRoutes and Middlewares from the rendered Traefik
	// labels, the instance's NetworkPolicies.
	labels := map[string]map[string]string{}
	routed := map[string][]int{}
	nets := map[string][]string{}
	var egress []string
	for _, n := range names {
		sv := m.Services[n]
		labels[n] = map[string]string(sv.Labels)
		if ports := routedPorts(sv.Labels); len(ports) > 0 {
			routed[n] = ports
		}
		for net := range sv.Networks {
			nets[net] = append(nets[net], n)
			if nc, ok := m.Networks[net]; ok && !bool(nc.External) && !nc.Internal {
				egress = append(egress, n)
			}
		}
		if len(sv.Networks) == 0 && sv.NetworkMode == "" {
			nets["default"] = append(nets["default"], n)
			egress = append(egress, n)
		}
	}
	headless, err := t.podsService()
	if err != nil {
		return Plan{}, err
	}
	services = append(services, headless)
	aliases, err := t.companionServices(podOf)
	if err != nil {
		return Plan{}, err
	}
	services = append(services, aliases...)
	for _, n := range names {
		if podOf[n] != n {
			continue
		}
		svc, err := t.clusterService(n, names, podOf, routed)
		if err != nil {
			return Plan{}, err
		}
		if svc != nil {
			services = append(services, svc)
		}
	}
	// Network aliases (and container_name): a ClusterIP Service
	// <instance>--<alias> on the aliased pod's ports, created before
	// the pods; the backend gives every pod a hostAliases entry with its
	// allocated clusterIP.
	aliasOf, _ := t.aliases()
	aliasSvc := map[string]string{}
	for _, a := range slices.Sorted(mapKeys(aliasOf)) {
		n := aliasOf[a]
		name := ObjectName(t.in.Instance, a)
		svc, err := t.podService(name, "alias "+a, podOf[n], names, podOf, routed)
		if err != nil {
			return Plan{}, err
		}
		if svc == nil {
			return Plan{}, refused("service %s answers to alias %s but serves no declared port (expose it)", n, a)
		}
		services = append(services, svc)
		aliasSvc[a] = name
	}
	edge := t.in.EdgeNamespace
	if edge == "" {
		edge = EdgeNamespace
	}
	routes, err := IngressObjects(t.in.Instance, edge, t.in.Namespace, labels)
	if err == nil && t.in.VPNOnly {
		markVPNOnly(routes)
	}
	if err != nil {
		return Plan{}, err
	}
	pols, err := InstancePolicies(PolicyInput{Instance: t.in.Instance, Namespace: t.in.Namespace, CoreNamespace: t.in.CoreNamespace,
		RoutedPorts: routed, CompanionPorts: t.in.CompanionPorts, Networks: nets, Egress: egress, Pods: podOf, Settings: t.in.Settings,
		VPNService: t.in.IngressService, VPNSlot: t.in.VPNSlot})
	if err != nil {
		return Plan{}, err
	}
	services = append(services, pols...)
	services = append(services, routes...)
	for _, name := range slices.Sorted(mapKeys(t.rootPVCs)) {
		if !t.done["pvc/"+name] {
			return Plan{}, refused("service %s runs as root and mounts a volume no non-root service mounts (its owner on Kubernetes)", t.rootPVCs[name])
		}
	}
	plan := Plan{Services: map[string]string{}, Aliases: aliasSvc}
	for _, n := range names {
		plan.Services[n] = ObjectName(t.in.Instance, podOf[n])
	}
	plan.Steps = append(plan.Steps, Step{Objects: append(t.shared, services...)})
	order, waits, err := t.order(names, podOf)
	if err != nil {
		return Plan{}, err
	}
	for _, n := range order {
		plan.Steps = append(plan.Steps, Step{Objects: []*unstructured.Unstructured{workloads[n]}, Wait: waits[n]})
	}
	return plan, nil
}

// compat runs templates' Kubernetes rules on the model's services.
func (t *translator) compat() error {
	m := t.in.Model
	if _, err := t.aliases(); err != nil {
		return err
	}
	for _, n := range slices.Sorted(mapKeys(m.Services)) {
		s := m.Services[n]
		switch {
		case s.NetworkMode == "host":
			return refused("service %s uses network_mode: host (not on Kubernetes)", n)
		case s.Privileged:
			return refused("service %s is privileged (not on Kubernetes)", n)
		case s.Pid == "host":
			return refused("service %s shares the host's %s namespace (not on Kubernetes)", n, "pid")
		case s.Ipc == "host":
			return refused("service %s shares the host's %s namespace (not on Kubernetes)", n, "ipc")
		case len(s.ExtraHosts) > 0:
			return refused("service %s sets extra_hosts (not on Kubernetes)", n)
		case s.Scale != nil && *s.Scale > 1:
			return refused("service %s sets replicas above 1 (not on Kubernetes)", n)
		}
		for _, d := range s.Devices {
			switch d.Source {
			case "/dev/null":
			case "/dev/net/tun":
				return refused("service %s uses TUN/NET_ADMIN (not on Kubernetes; prefer a userspace mode)", n)
			default:
				return refused("service %s passes host devices (not on Kubernetes)", n)
			}
		}
		for _, c := range s.CapAdd {
			c = strings.TrimPrefix(strings.ToUpper(c), "CAP_")
			if c == "NET_ADMIN" {
				return refused("service %s uses TUN/NET_ADMIN (not on Kubernetes; prefer a userspace mode)", n)
			}
			if !slices.Contains(templates.KubeBaselineCaps, c) {
				return refused("service %s adds %s, outside the Kubernetes baseline", n, templates.ShownCap(c))
			}
		}
		if !podDNSLabel(n) {
			return refused("service %s: its name isn't a DNS label without \"--\" (not on Kubernetes)", n)
		}
		if n == PodsName {
			return refused("service %s: the name is reserved on Kubernetes (the instance's pod DNS)", n)
		}
		if s.User == "" && t.hostBind(s) {
			return refused("service %s binds a host path but has no numeric user", n)
		}
		if t.hostPathPod(n) && !groupNonZero(s.User, s.GroupAdd) {
			if t.hostBind(s) {
				return refused("service %s binds a host path but its group isn't set or is 0: set user \"<uid>:<gid>\" with a gid other than 0", n)
			}
			return refused("service %s shares a pod with a host path but its group isn't set or is 0: set user \"<uid>:<gid>\" with a gid other than 0", n)
		}
		if s.User != "" {
			uid, _, err := numericUser(s.User)
			if err != nil {
				return refused("service %s runs as a non-numeric user: Kubernetes needs a numeric uid", n)
			}
			if uid == 0 {
				if !t.isJob(n) {
					return refused("service %s runs as root (user 0)", n)
				}
				if !t.oneShotRoot(n) {
					return refused("service %s runs as root (user 0): only a one-shot job (restart no or on-failure) with cap_drop [ALL], cap_add within CHOWN, DAC_OVERRIDE, FOWNER, no ports and no routes may", n)
				}
				if _, g, _ := numericUser(s.User); g == nil || *g == 0 || slices.Contains(s.GroupAdd, "0") {
					return refused("service %s runs as root with group 0: set user \"0:<gid>\" with a gid other than 0", n)
				}
				if why := t.rootBind(n); why != "" {
					return refused("service %s runs as root with %s", n, why)
				}
			}
		}
		for _, p := range s.Ports {
			if pub, _ := strconv.Atoi(p.Published); pub > 0 && slices.Contains(t.corePorts(), pub) {
				return refused("service %s publishes port %d, a core port", n, pub)
			}
		}
	}
	return nil
}

// aliases are the instance's network aliases and container_names (alias
// → its compose service), the Hub's own companion aliases left out
// (their Services are companionServices). Refused: one that isn't a DNS
// label without "--", is a compose service name, or names two services.
func (t *translator) aliases() (map[string]string, error) {
	m := t.in.Model
	out := map[string]string{}
	add := func(n, a string) error {
		if t.companionAlias(n, a) {
			return nil
		}
		if !podDNSLabel(a) {
			return refused("service %s answers to alias %s, not a DNS label without \"--\" (not on Kubernetes)", n, a)
		}
		if _, ok := m.Services[a]; ok {
			return refused("service %s answers to alias %s, also a compose service name", n, a)
		}
		if a == PodsName {
			return refused("service %s answers to alias %s, reserved on Kubernetes (the instance's pod DNS)", n, a)
		}
		if prev, ok := out[a]; ok && prev != n {
			return refused("alias %s names two services (%s, %s)", a, min(prev, n), max(prev, n))
		}
		out[a] = n
		return nil
	}
	for _, n := range slices.Sorted(mapKeys(m.Services)) {
		s := m.Services[n]
		if s.ContainerName != "" {
			if err := add(n, s.ContainerName); err != nil {
				return nil, err
			}
		}
		for _, net := range slices.Sorted(mapKeys(s.Networks)) {
			if nc := s.Networks[net]; nc != nil {
				for _, a := range nc.Aliases {
					if err := add(n, a); err != nil {
						return nil, err
					}
				}
			}
		}
	}
	if len(out) > MaxAliases {
		return nil, refused("more than %d network aliases (not on Kubernetes)", MaxAliases)
	}
	return out, nil
}

// hostBind: s binds a host path (a shared folder: not the template's
// files, not a data file).
func (t *translator) hostBind(s types.ServiceConfig) bool {
	tplPrefix := "templates/" + t.in.Template + "/"
	for _, v := range s.Volumes {
		if v.Type != types.VolumeTypeBind {
			continue
		}
		if _, ok := t.in.AppFiles[v.Source]; ok {
			continue
		}
		if rel := strings.TrimPrefix(path.Clean(v.Source), "./"); strings.HasPrefix(rel, tplPrefix) || rel+"/" == tplPrefix {
			continue
		}
		if path.IsAbs(v.Source) {
			return true
		}
	}
	return false
}

// hostPathPod: n's pod (n, the service whose network it shares, and
// every service sharing it) mounts a host path.
func (t *translator) hostPathPod(n string) bool {
	m := t.in.Model
	owner := func(x string) string {
		if o, ok := strings.CutPrefix(m.Services[x].NetworkMode, types.NetworkModeServicePrefix); ok {
			return o
		}
		return x
	}
	pod := owner(n)
	for x, s := range m.Services {
		if owner(x) == pod && t.hostBind(s) {
			return true
		}
	}
	return false
}

// groupNonZero: user names a gid other than 0 and groupAdd holds no 0 (a
// host-path pod never runs with group 0).
func groupNonZero(user string, groupAdd []string) bool {
	_, g, ok := strings.Cut(user, ":")
	if n, err := strconv.ParseInt(g, 10, 64); !ok || err != nil || n == 0 {
		return false
	}
	for _, x := range groupAdd {
		if n, err := strconv.ParseInt(strings.TrimSpace(x), 10, 64); err == nil && n == 0 {
			return false
		}
	}
	return true
}

// podDNSLabelRe: a compose service name that can be a pod's hostname.
var podDNSLabelRe = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$`)

// podDNSLabel: n can be a pod hostname, and no Hub object name
// (<instance>--…, portcullis-mcp-<id>--…) can answer for it in the
// namespace's search domain.
func podDNSLabel(n string) bool { return podDNSLabelRe.MatchString(n) && !strings.Contains(n, "--") }

// companionAlias: a the Hub's own gate alias of a companion on service n
// (the override's portcullis-proxy alias: the alias Service on
// Kubernetes).
func (t *translator) companionAlias(n, a string) bool {
	for _, c := range t.in.Companions {
		if c.Alias == a && c.Service == n {
			return true
		}
	}
	return false
}

// rootBind: why a one-shot root job's mounts are refused ("" = fine):
// a root pod's volumes are only emptyDir, the instance's own PVCs and its
// own ConfigMaps/Secrets (core's admission): its template files (the
// instance's ConfigMap, read-only) yes, no host path (read-only
// included), no data file (a projected volume).
func (t *translator) rootBind(n string) string {
	tplPrefix := "templates/" + t.in.Template + "/"
	for _, v := range t.in.Model.Services[n].Volumes {
		if v.Type != types.VolumeTypeBind {
			continue
		}
		if _, ok := t.in.AppFiles[v.Source]; ok {
			return "a data file mounted"
		}
		if rel := strings.TrimPrefix(path.Clean(v.Source), "./"); strings.HasPrefix(rel, tplPrefix) || rel+"/" == tplPrefix {
			continue // the instance's own ConfigMap, read-only
		}
		return "a host bind"
	}
	return ""
}

// oneShotCaps are the capabilities a one-shot root job may add.
var oneShotCaps = []string{"CHOWN", "DAC_OVERRIDE", "FOWNER"}

// oneShotRoot: job n may run as uid 0 (the controller's ruling): restart
// no or on-failure, no ports, no Traefik routers, its own pod (no
// network_mode service: either way), cap_drop ALL and cap_add within
// oneShotCaps.
func (t *translator) oneShotRoot(n string) bool {
	m := t.in.Model
	s := m.Services[n]
	if r := s.Restart; r != "" && r != types.RestartPolicyNo && r != types.RestartPolicyOnFailure && !strings.HasPrefix(r, types.RestartPolicyOnFailure+":") {
		return false
	}
	if len(s.Ports) > 0 || strings.HasPrefix(s.NetworkMode, types.NetworkModeServicePrefix) {
		return false
	}
	for k := range s.Labels {
		if strings.HasPrefix(templates.FoldKey(k), "traefik.http.routers.") {
			return false
		}
	}
	for o, os := range m.Services {
		if o != n && os.NetworkMode == types.NetworkModeServicePrefix+n {
			return false
		}
	}
	if !slices.ContainsFunc(s.CapDrop, func(c string) bool { return strings.EqualFold(strings.TrimPrefix(strings.ToUpper(c), "CAP_"), "ALL") }) {
		return false
	}
	for _, c := range s.CapAdd {
		if !slices.Contains(oneShotCaps, strings.TrimPrefix(strings.ToUpper(c), "CAP_")) {
			return false
		}
	}
	return true
}

func (t *translator) corePorts() []int {
	if len(t.in.Settings.CorePorts) > 0 {
		return t.in.Settings.CorePorts
	}
	return templates.KubeCorePorts(nil)
}

func mapKeys[K comparable, V any](m map[K]V) func(func(K) bool) {
	return func(yield func(K) bool) {
		for k := range m {
			if !yield(k) {
				return
			}
		}
	}
}

// numericUser parses "uid[:gid]" (numeric only).
func numericUser(u string) (int64, *int64, error) {
	us, gs, hasG := strings.Cut(u, ":")
	uid, err := strconv.ParseInt(us, 10, 64)
	if err != nil || uid < 0 || uid > math.MaxInt32 {
		return 0, nil, fmt.Errorf("not numeric")
	}
	if !hasG {
		return uid, nil, nil
	}
	gid, err := strconv.ParseInt(gs, 10, 64)
	if err != nil || gid < 0 || gid > math.MaxInt32 {
		return 0, nil, fmt.Errorf("not numeric")
	}
	return uid, &gid, nil
}

// envSecret is the instance's env Secret (the services' interpolated
// environment): one key per service and variable ("<service>.<VAR>"),
// read by secretKeyRef, so each service gets exactly its own variables
// and no value appears in a pod spec.
func (t *translator) envSecret() error {
	data := map[string][]byte{}
	for svc, s := range t.in.Model.Services {
		for k, v := range s.Environment {
			if v != nil && !(t.in.VPNSlot != nil && k == "PORTCULLIS_VPN_EDGE") {
				data[envKey(svc, k)] = []byte(*v)
			}
		}
	}
	if t.in.VPNSlot != nil {
		edge := t.in.Settings.WGEdgeServiceIP + ":" + strconv.Itoa(9001+*t.in.VPNSlot)
		for _, svc := range t.vpnPodServices() {
			data[envKey(svc, "PORTCULLIS_VPN_EDGE")] = []byte(edge)
		}
	}
	name := EnvSecretName(t.in.Instance)
	if err := t.claim("secret", name, "the instance env"); err != nil {
		return err
	}
	s := &corev1.Secret{TypeMeta: metav1.TypeMeta{APIVersion: "v1", Kind: "Secret"}, ObjectMeta: meta(name, t.in.Namespace, t.labels("")), Type: corev1.SecretTypeOpaque, Data: data}
	return t.addShared(s)
}

// vpnPodServices are the services of the VPN ingress service's pod.
func (t *translator) vpnPodServices() []string {
	ing := t.in.IngressService
	out := []string{ing}
	for n, s := range t.in.Model.Services {
		if s.NetworkMode == types.NetworkModeServicePrefix+ing {
			out = append(out, n)
		}
	}
	slices.Sort(out[1:])
	return out
}

func envKey(service, name string) string { return sanitizeKey(service) + "." + name }

// sanitizeKey keeps a ConfigMap/Secret key's allowed characters.
func sanitizeKey(s string) string {
	return strings.Map(func(r rune) rune {
		if r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '-' || r == '_' || r == '.' {
			return r
		}
		return '_'
	}, s)
}

func (t *translator) addShared(o any) error {
	u, err := toUnstructured(o)
	if err != nil {
		return err
	}
	t.shared = append(t.shared, u)
	return nil
}

// templateFiles is the ConfigMap of the template files compose binds
// (at most 1 MiB in all).
func (t *translator) templateFiles() error {
	if len(t.in.TemplateFiles) == 0 {
		return nil
	}
	total := 0
	h := sha256.New()
	keys := slices.Sorted(mapKeys(t.in.TemplateFiles))
	data := map[string]string{}
	bin := map[string][]byte{}
	t.tplItems = map[string]string{}
	for i, p := range keys {
		b := t.in.TemplateFiles[p]
		total += len(b) + len(p)
		fmt.Fprintf(h, "%s\x00%d\x00", p, len(b))
		h.Write(b)
		k := fmt.Sprintf("f%03d-%s", i, sanitizeKey(path.Base(p)))
		if len(k) > 250 {
			k = k[:250]
		}
		t.tplItems[p] = k
		if isUTF8(b) {
			data[k] = string(b)
		} else {
			bin[k] = b
		}
	}
	if total > MaxObject-16<<10 {
		return refused("template files for %s exceed 1 MiB", t.in.Template)
	}
	sum := hex.EncodeToString(h.Sum(nil))
	t.tplCM = TemplateFilesName(t.in.Instance, sum)
	if err := t.claim("configmap", t.tplCM, "the template files"); err != nil {
		return err
	}
	cm := &corev1.ConfigMap{TypeMeta: metav1.TypeMeta{APIVersion: "v1", Kind: "ConfigMap"}, ObjectMeta: meta(t.tplCM, t.in.Namespace, t.labels("")), Data: data}
	if len(bin) > 0 {
		cm.BinaryData = bin
	}
	return t.addShared(cm)
}

func isUTF8(b []byte) bool {
	return strings.ToValidUTF8(string(b), "�") == string(b) && !strings.ContainsRune(string(b), 0)
}

func checkSize(o *unstructured.Unstructured) error {
	b, err := json.Marshal(o.Object)
	if err != nil {
		return err
	}
	if len(b) > MaxObject {
		return refused("%s %s exceeds 1 MiB", strings.ToLower(o.GetKind()), o.GetName())
	}
	return nil
}

// order is the workloads' apply order (depends_on, a topological order,
// names breaking ties) and what each step waits for.
func (t *translator) order(names []string, podOf map[string]string) ([]string, map[string]WaitKind, error) {
	m := t.in.Model
	deps := map[string]map[string]bool{}
	waits := map[string]WaitKind{}
	for _, n := range names {
		p := podOf[n]
		if deps[p] == nil {
			deps[p] = map[string]bool{}
		}
		for d, c := range m.Services[n].DependsOn {
			if _, ok := m.Services[d]; !ok {
				continue // a profile left it off
			}
			dp := podOf[d]
			if dp == p {
				continue
			}
			deps[p][dp] = true
			switch c.Condition {
			case types.ServiceConditionCompletedSuccessfully:
				waits[dp] = WaitComplete
			case types.ServiceConditionHealthy:
				if waits[dp] != WaitComplete {
					waits[dp] = WaitReady
				}
			}
		}
	}
	var out []string
	done := map[string]bool{}
	for len(out) < len(deps) {
		progress := false
		for _, n := range names {
			if podOf[n] != n || done[n] {
				continue
			}
			ready := true
			for d := range deps[n] {
				ready = ready && done[d]
			}
			if ready {
				out = append(out, n)
				done[n] = true
				progress = true
			}
		}
		if !progress {
			return nil, nil, refused("the services' depends_on form a cycle")
		}
	}
	return out, waits, nil
}

// toUnstructured converts a typed object.
func toUnstructured(o any) (*unstructured.Unstructured, error) {
	m, err := defaultConverter(o)
	if err != nil {
		return nil, err
	}
	return &unstructured.Unstructured{Object: m}, nil
}

// isJob: a one-off job (manifest jobs, service_completed_successfully
// targets, restart "no").
func (t *translator) isJob(n string) bool {
	if t.in.Jobs[n] {
		return true
	}
	for _, o := range t.in.Model.Services {
		if d, ok := o.DependsOn[n]; ok && d.Condition == types.ServiceConditionCompletedSuccessfully {
			return true
		}
	}
	return t.in.Model.Services[n].Restart == types.RestartPolicyNo
}

func (t *translator) workload(n string, members []string) (*unstructured.Unstructured, error) {
	m := t.in.Model
	s := m.Services[n]
	ps := &podSpec{t: t, pod: n}
	if err := ps.container(n, s, true); err != nil {
		return nil, err
	}
	for _, o := range members {
		if err := ps.container(o, m.Services[o], false); err != nil {
			return nil, err
		}
	}
	spec := ps.finish()
	t.place.apply(&spec)
	labels := t.labels(n)
	podLabels := t.labels(n)
	for _, net := range ps.networks {
		podLabels[LabelNetPrefix+sanitize(net)] = "true"
	}
	if ps.egress {
		podLabels[LabelEgress] = "true"
	}
	if t.in.VPNSlot != nil && n == t.in.IngressService {
		podLabels[LabelVPNSlot] = strconv.Itoa(*t.in.VPNSlot)
	}
	for _, c := range t.in.Companions {
		if c.Service == n || slices.Contains(members, c.Service) {
			podLabels[LabelMCPCompanion] = "true"
		}
	}
	// Compose labels and the service of each container: annotations
	// (per container), never labels.
	labelsOf, svcOf := map[string]map[string]string{}, map[string]string{}
	for _, svc := range append([]string{n}, members...) {
		svcOf[containerName(svc)] = svc
		if l := m.Services[svc].Labels; len(l) > 0 {
			labelsOf[containerName(svc)] = map[string]string(l)
		}
	}
	ann := map[string]string{}
	b, _ := json.Marshal(svcOf)
	ann[AnnotationServices] = string(b)
	if len(labelsOf) > 0 {
		b, _ := json.Marshal(labelsOf)
		ann[AnnotationComposeLabels] = string(b)
	}
	tmpl := corev1.PodTemplateSpec{ObjectMeta: metav1.ObjectMeta{Labels: podLabels, Annotations: ann}, Spec: spec}
	name := ObjectName(t.in.Instance, n)
	if t.isJob(n) {
		if uid, _, err := numericUser(s.User); s.User != "" && err == nil && uid == 0 {
			tmpl.Labels[LabelOneShot] = "true"
		}
		tmpl.Spec.RestartPolicy = corev1.RestartPolicyNever
		zero := int32(0)
		j := &batchv1.Job{TypeMeta: metav1.TypeMeta{APIVersion: "batch/v1", Kind: "Job"}, ObjectMeta: meta(name, t.in.Namespace, labels),
			Spec: batchv1.JobSpec{BackoffLimit: &zero, Template: tmpl}}
		return toUnstructured(j)
	}
	replicas := int32(1)
	if s.Scale != nil && *s.Scale == 0 {
		replicas = 0
	}
	d := &appsv1.Deployment{TypeMeta: metav1.TypeMeta{APIVersion: "apps/v1", Kind: "Deployment"}, ObjectMeta: meta(name, t.in.Namespace, labels),
		Spec: appsv1.DeploymentSpec{
			Replicas: &replicas,
			Selector: &metav1.LabelSelector{MatchLabels: t.labels(n)},
			Strategy: appsv1.DeploymentStrategy{Type: appsv1.RecreateDeploymentStrategyType},
			Template: tmpl,
		}}
	return toUnstructured(d)
}

// podSpec collects one pod's containers and volumes.
type podSpec struct {
	t          *translator
	pod        string
	containers []corev1.Container
	inits      []corev1.Container
	volumes    []corev1.Volume
	volNames   map[string]bool
	networks   []string
	egress     bool
	needBin    bool
	seeds      int
	sc         *corev1.PodSecurityContext
	grace      *int64
}

func (p *podSpec) addVolume(v corev1.Volume) {
	if p.volNames == nil {
		p.volNames = map[string]bool{}
	}
	if p.volNames[v.Name] {
		return
	}
	p.volNames[v.Name] = true
	p.volumes = append(p.volumes, v)
}

func seconds(d *types.Duration, def time.Duration) int32 {
	v := def
	if d != nil {
		v = time.Duration(*d)
	}
	s := int32(math.Ceil(v.Seconds()))
	if s < 1 {
		s = 1
	}
	return s
}

// probePeriodMax is the readiness and liveness period on Kubernetes (K17):
// compose's 30 / 60 s intervals are for a docker exec per check; kubelet
// probes keep the old fast cadence (an httpGet costs no exec).
const probePeriodMax = 10

// routedPorts are a service's Traefik loadbalancer ports (its labels
// traefik.http.services.<x>.loadbalancer.server.port), in label order.
func routedPorts(labels types.Labels) []int {
	var out []int
	for _, k := range slices.Sorted(mapKeys(map[string]string(labels))) {
		fk := templates.FoldKey(k)
		if strings.HasPrefix(fk, "traefik.http.services.") && strings.HasSuffix(fk, ".loadbalancer.server.port") {
			if port, err := strconv.Atoi(labels[k]); err == nil {
				out = append(out, port)
			}
		}
	}
	return out
}

// servedPorts are the TCP ports service n serves to others — what its pod
// Service and alias Services carry (podService): its Traefik loadbalancer
// ports, its AI companion ports, `expose` and the published ports'
// targets. K17 maps an HTTP check to an httpGet only on one of these: a
// health endpoint on a loopback-only port stays an exec.
func (t *translator) servedPorts(n string, s types.ServiceConfig) map[int]bool {
	out := map[int]bool{}
	for _, p := range routedPorts(s.Labels) {
		out[p] = true
	}
	for _, p := range t.in.CompanionPorts[n] {
		out[p] = true
	}
	for _, e := range s.Expose {
		num, proto, _ := strings.Cut(e, "/")
		if port, err := strconv.Atoi(num); err == nil && !strings.EqualFold(proto, "udp") {
			out[port] = true
		}
	}
	for _, sp := range s.Ports {
		if !strings.EqualFold(sp.Protocol, "udp") {
			out[int(sp.Target)] = true
		}
	}
	return out
}

// probes maps a compose healthcheck (K17): the handler is an httpGet for
// an exec-form wget / curl of a loopback URL on a port in served
// (httpProbe), else the exec;
// readiness (retries) and liveness (retries × 2) every min(interval, 10s);
// with a start_period, a startup probe every period (start_interval when
// set, else that period) with failureThreshold ceil(start_period /
// period) + ceil(retries × interval / period) — core's chart helper and
// tests/k8s_parity.py use the same rule. Kubelet runs the readiness probe
// as soon as the startup probe passes.
func probes(h *types.HealthCheckConfig, served map[int]bool) (ready, live, startup *corev1.Probe) {
	if h == nil || h.Disable || len(h.Test) == 0 || h.Test[0] == "NONE" {
		return nil, nil, nil
	}
	var cmd []string
	switch h.Test[0] {
	case "CMD-SHELL":
		cmd = []string{"sh", "-c", strings.Join(h.Test[1:], " ")}
	case "CMD":
		cmd = append([]string(nil), h.Test[1:]...)
	default:
		cmd = []string{"sh", "-c", strings.Join(h.Test, " ")}
	}
	handler := corev1.ProbeHandler{Exec: &corev1.ExecAction{Command: cmd}}
	if h.Test[0] == "CMD" {
		if get, ok := httpProbe(cmd, served); ok {
			handler = corev1.ProbeHandler{HTTPGet: get}
		}
	}
	interval := seconds(h.Interval, 30*time.Second)
	timeout := seconds(h.Timeout, 30*time.Second)
	retries := int32(3)
	if h.Retries != nil {
		retries = int32(*h.Retries)
	}
	period := min(interval, probePeriodMax)
	mk := func(fail int32) *corev1.Probe {
		return &corev1.Probe{ProbeHandler: *handler.DeepCopy(), PeriodSeconds: period, TimeoutSeconds: timeout, FailureThreshold: fail}
	}
	ready, live = mk(retries), mk(retries*2)
	if h.StartPeriod != nil && time.Duration(*h.StartPeriod) > 0 {
		// The startup probe runs every start_interval when set, else at
		// the probes' period: ceil(start_period / period) tries, then the
		// time to unhealthy (retries × interval) at that period.
		sp := period
		if h.StartInterval != nil && time.Duration(*h.StartInterval) > 0 {
			sp = seconds(h.StartInterval, 0)
		}
		st := time.Duration(*h.StartPeriod).Seconds()
		startup = mk(int32(math.Ceil(st/float64(sp))) + int32(math.Ceil(float64(retries)*float64(interval)/float64(sp))))
		startup.PeriodSeconds = sp
	}
	return ready, live, startup
}

// httpCheckURL is a healthcheck URL httpProbe maps: plain http to the
// container's own loopback (127.0.0.1 or localhost) with a port, then an
// optional path of printable ASCII.
var httpCheckURL = regexp.MustCompile(`^http://((?:127\.0\.0\.1|localhost):([0-9]{1,5}))(/[!-~]*)?$`)

var curlShortFlags = regexp.MustCompile(`^-[fsSL]+$`)

// timeoutValue is a wget -T / curl -m value httpProbe takes: 1–5 digits
// (at most 65535, checked after).
var timeoutValue = regexp.MustCompile(`^[0-9]{1,5}$`)

// httpProbe maps an exec-form HTTP healthcheck to an httpGet (K17): argv
// is `wget` with only -q, --spider, -O /dev/null|-, -T <n> and either -O
// or --spider, or `curl` with only -f/-s/-S/-L (combined or long),
// -o /dev/null|-, -m / --max-time <n> and a fail flag (without one curl
// passes on 4xx / 5xx, which an httpGet doesn't), then the URL last. The
// probe sends the URL's own host:port as Host (apps that check Host see
// what the check sent) to the pod's address, so the URL's port must be one
// in served (servedPorts: the service serves it to others, so it listens
// beyond loopback). A timeout <n> is 1–5 digits, at most 65535 (the chart
// and tests/k8s_parity.py take the same range). Anything else stays an
// exec.
func httpProbe(argv []string, served map[int]bool) (*corev1.HTTPGetAction, bool) {
	if len(argv) < 2 || argv[0] != "wget" && argv[0] != "curl" {
		return nil, false
	}
	m := httpCheckURL.FindStringSubmatch(argv[len(argv)-1])
	if m == nil {
		return nil, false
	}
	port, err := strconv.Atoi(m[2])
	if err != nil || port < 1 || port > 65535 || !served[port] {
		return nil, false
	}
	wget := argv[0] == "wget"
	ok := false // wget: -O or --spider (else it writes a file); curl: a fail flag
	args := argv[1 : len(argv)-1]
	value := func(i int, good func(string) bool) bool { return i < len(args) && good(args[i]) }
	dest := func(v string) bool { return v == "/dev/null" || v == "-" }
	num := func(v string) bool {
		n, err := strconv.Atoi(v)
		return timeoutValue.MatchString(v) && err == nil && n <= 65535
	}
	for i := 0; i < len(args); i++ {
		a := args[i]
		switch {
		case wget && a == "-q":
		case wget && a == "--spider":
			ok = true
		case wget && a == "-O", !wget && a == "-o":
			if i++; !value(i, dest) {
				return nil, false
			}
			ok = ok || wget
		case wget && a == "-T", !wget && (a == "-m" || a == "--max-time"):
			if i++; !value(i, num) {
				return nil, false
			}
		case !wget && curlShortFlags.MatchString(a):
			ok = ok || strings.Contains(a, "f")
		case !wget && a == "--fail":
			ok = true
		case !wget && (a == "--silent" || a == "--show-error" || a == "--location"):
		default:
			return nil, false
		}
	}
	if !ok {
		return nil, false
	}
	p := m[3]
	if p == "" {
		p = "/"
	}
	return &corev1.HTTPGetAction{Path: p, Port: intstr.FromInt32(int32(port)), Scheme: corev1.URISchemeHTTP,
		HTTPHeaders: []corev1.HTTPHeader{{Name: "Host", Value: m[1]}}}, true
}

func (p *podSpec) container(n string, s types.ServiceConfig, main bool) error {
	t := p.t
	img, ok := t.in.Digests[s.Image]
	if !ok || img == "" {
		return refused("service %s: its image is not resolved to a digest", n)
	}
	c := corev1.Container{Name: containerName(n), Image: img, ImagePullPolicy: corev1.PullIfNotPresent}
	if len(s.Entrypoint) > 0 {
		c.Command = append([]string(nil), s.Entrypoint...)
	}
	if len(s.Command) > 0 {
		c.Args = append([]string(nil), s.Command...)
	}
	c.WorkingDir = s.WorkingDir
	vpnPod := t.in.VPNSlot != nil && slices.Contains(t.vpnPodServices(), n)
	for _, k := range slices.Sorted(mapKeys(s.Environment)) {
		if s.Environment[k] == nil || vpnPod && k == "PORTCULLIS_VPN_EDGE" {
			continue
		}
		c.Env = append(c.Env, corev1.EnvVar{Name: k, ValueFrom: &corev1.EnvVarSource{SecretKeyRef: &corev1.SecretKeySelector{
			LocalObjectReference: corev1.LocalObjectReference{Name: EnvSecretName(t.in.Instance)}, Key: envKey(n, k)}}})
	}
	if vpnPod {
		c.Env = append(c.Env, corev1.EnvVar{Name: "PORTCULLIS_VPN_EDGE", ValueFrom: &corev1.EnvVarSource{SecretKeyRef: &corev1.SecretKeySelector{
			LocalObjectReference: corev1.LocalObjectReference{Name: EnvSecretName(t.in.Instance)}, Key: envKey(n, "PORTCULLIS_VPN_EDGE")}}})
	}
	// Security context.
	sc := &corev1.SecurityContext{}
	var uid int64 = -1
	var gid *int64
	if s.User != "" {
		u, g, err := numericUser(s.User)
		if err != nil {
			return refused("service %s runs as a non-numeric user: Kubernetes needs a numeric uid", n)
		}
		uid, gid = u, g
		sc.RunAsUser = &u
		if u == 0 {
			// Only a one-shot root job gets here (compat): never more
			// privilege than root already has.
			esc := false
			sc.AllowPrivilegeEscalation = &esc
		}
		if g != nil {
			sc.RunAsGroup = g
		}
	}
	caps := &corev1.Capabilities{}
	for _, d := range s.CapDrop {
		caps.Drop = append(caps.Drop, corev1.Capability(strings.TrimPrefix(strings.ToUpper(d), "CAP_")))
	}
	slices.SortFunc(caps.Drop, func(a, b corev1.Capability) int {
		switch {
		case a == "ALL":
			return -1
		case b == "ALL":
			return 1
		}
		return strings.Compare(string(a), string(b))
	})
	for _, a := range s.CapAdd {
		caps.Add = append(caps.Add, corev1.Capability(strings.TrimPrefix(strings.ToUpper(a), "CAP_")))
	}
	if len(caps.Add)+len(caps.Drop) > 0 {
		sc.Capabilities = caps
	}
	if s.ReadOnly {
		ro := true
		sc.ReadOnlyRootFilesystem = &ro
	}
	for _, o := range s.SecurityOpt {
		if o == "no-new-privileges:true" || o == "no-new-privileges" || o == "no-new-privileges=true" {
			f := false
			sc.AllowPrivilegeEscalation = &f
		}
	}
	c.SecurityContext = sc
	if main {
		p.sc = &corev1.PodSecurityContext{SeccompProfile: &corev1.SeccompProfile{Type: corev1.SeccompProfileTypeRuntimeDefault}}
		for _, g := range s.GroupAdd {
			v, err := strconv.ParseInt(g, 10, 64)
			if err != nil {
				return refused("service %s adds a non-numeric group: Kubernetes needs a numeric gid", n)
			}
			p.sc.SupplementalGroups = append(p.sc.SupplementalGroups, v)
		}
		// fsGroup: the service's gid (its uid without one), so the 0440
		// Secret and ConfigMap mounts are readable by that service only.
		// Never fsGroup 0 (a root group on every volume).
		if gid != nil && *gid != 0 {
			p.sc.FSGroup = gid
		} else if gid == nil && uid > 0 {
			u := uid
			p.sc.FSGroup = &u
		}
		if s.StopGracePeriod != nil {
			g := int64(math.Ceil(time.Duration(*s.StopGracePeriod).Seconds()))
			p.grace = &g
		}
	}
	// Probes.
	c.ReadinessProbe, c.LivenessProbe, c.StartupProbe = probes(s.HealthCheck, t.servedPorts(n, s))
	if s.StopSignal != "" {
		c.Lifecycle = &corev1.Lifecycle{PreStop: &corev1.LifecycleHandler{Exec: &corev1.ExecAction{Command: []string{"kill", "-s", strings.TrimPrefix(s.StopSignal, "SIG"), "1"}}}}
	}
	// Memory: the limit is the request; none = DefaultMemory (§3.4).
	q := resource.MustParse(DefaultMemory)
	if mem := serviceMemory(s); mem > 0 {
		q = *resource.NewQuantity(mem, resource.BinarySI)
	}
	c.Resources = corev1.ResourceRequirements{Limits: corev1.ResourceList{corev1.ResourceMemory: q}, Requests: corev1.ResourceList{corev1.ResourceMemory: q.DeepCopy()}}
	// Networks.
	for _, net := range slices.Sorted(mapKeys(s.Networks)) {
		if !slices.Contains(p.networks, net) {
			p.networks = append(p.networks, net)
		}
		if nc, ok := t.in.Model.Networks[net]; ok && !bool(nc.External) && !nc.Internal {
			p.egress = true
		}
	}
	if len(s.Networks) == 0 && s.NetworkMode == "" {
		// compose's implicit default network (not internal).
		if !slices.Contains(p.networks, "default") {
			p.networks = append(p.networks, "default")
		}
		p.egress = true
	}
	// tmpfs and shm.
	for i, tf := range s.Tmpfs {
		target, opts, _ := strings.Cut(tf, ":")
		ed := &corev1.EmptyDirVolumeSource{Medium: corev1.StorageMediumMemory}
		for _, o := range strings.Split(opts, ",") {
			if v, ok := strings.CutPrefix(o, "size="); ok {
				if q, err := resource.ParseQuantity(sizeQuantity(v)); err == nil {
					ed.SizeLimit = &q
				}
			}
		}
		vn := fmt.Sprintf("tmpfs-%s-%d", containerName(n), i)
		p.addVolume(corev1.Volume{Name: vn, VolumeSource: corev1.VolumeSource{EmptyDir: ed}})
		c.VolumeMounts = append(c.VolumeMounts, corev1.VolumeMount{Name: vn, MountPath: target})
	}
	if s.ShmSize > 0 {
		q := *resource.NewQuantity(int64(s.ShmSize), resource.BinarySI)
		vn := "shm-" + containerName(n)
		p.addVolume(corev1.Volume{Name: vn, VolumeSource: corev1.VolumeSource{EmptyDir: &corev1.EmptyDirVolumeSource{Medium: corev1.StorageMediumMemory, SizeLimit: &q}}})
		c.VolumeMounts = append(c.VolumeMounts, corev1.VolumeMount{Name: vn, MountPath: "/dev/shm"})
	}
	if err := p.mounts(n, s, &c, uid, gid); err != nil {
		return err
	}
	p.containers = append(p.containers, c)
	return nil
}

// sizeQuantity maps docker's size units (1g, 64m, 512k) to a quantity.
func sizeQuantity(v string) string {
	v = strings.TrimSpace(v)
	for _, u := range []struct{ d, k string }{{"k", "Ki"}, {"m", "Mi"}, {"g", "Gi"}} {
		if s, ok := strings.CutSuffix(strings.ToLower(v), u.d); ok {
			return s + u.k
		}
	}
	return v
}

// containerName is a DNS label from a compose service name.
func containerName(n string) string {
	c := sanitize(n)
	if len(c) > maxName {
		sum := sha256.Sum256([]byte(n))
		c = strings.TrimRight(c[:maxName-9], "-") + "-" + hex.EncodeToString(sum[:])[:8]
	}
	return c
}

func (p *podSpec) mounts(n string, s types.ServiceConfig, c *corev1.Container, uid int64, gid *int64) error {
	t := p.t
	tplPrefix := "templates/" + t.in.Template + "/"
	for _, v := range s.Volumes {
		switch v.Type {
		case types.VolumeTypeTmpfs:
			ed := &corev1.EmptyDirVolumeSource{Medium: corev1.StorageMediumMemory}
			if v.Tmpfs != nil && v.Tmpfs.Size > 0 {
				q := *resource.NewQuantity(int64(v.Tmpfs.Size), resource.BinarySI)
				ed.SizeLimit = &q
			}
			vn := fmt.Sprintf("tmpfs-%s-%s", containerName(n), shortHash(v.Target))
			p.addVolume(corev1.Volume{Name: vn, VolumeSource: corev1.VolumeSource{EmptyDir: ed}})
			c.VolumeMounts = append(c.VolumeMounts, corev1.VolumeMount{Name: vn, MountPath: v.Target})
		case types.VolumeTypeVolume:
			if v.Source == "" {
				vn := "anon-" + containerName(n) + "-" + shortHash(v.Target)
				p.addVolume(corev1.Volume{Name: vn, VolumeSource: corev1.VolumeSource{EmptyDir: &corev1.EmptyDirVolumeSource{}}})
				c.VolumeMounts = append(c.VolumeMounts, corev1.VolumeMount{Name: vn, MountPath: v.Target, ReadOnly: v.ReadOnly})
				continue
			}
			if v.Source == templates.SecretsVolumeKey {
				if err := p.personSecret(n, v, c); err != nil {
					return err
				}
				continue
			}
			if err := p.pvc(n, v, c, uid, gid); err != nil {
				return err
			}
		case types.VolumeTypeBind:
			if err := p.bind(n, v, c, tplPrefix); err != nil {
				return err
			}
		default:
			return refused("service %s mounts a %s volume (not on Kubernetes)", n, templates.ShownVolumeType(v.Type))
		}
	}
	return nil
}

func shortHash(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])[:8]
}

func (p *podSpec) personSecret(n string, v types.ServiceVolumeConfig, c *corev1.Container) error {
	t := p.t
	sub := ""
	if v.Volume != nil {
		sub = v.Volume.Subpath
	}
	inst, key, ok := strings.Cut(sub, "/")
	if !ok || inst != t.in.Instance || key == "" {
		return refused("service %s mounts the per-person secrets at %q, not its own", n, sub)
	}
	name := PersonSecretName(t.in.Instance, key)
	if !t.done["secret/"+name] {
		if err := t.claim("secret", name, "the per-person secrets "+key); err != nil {
			return err
		}
		data := map[string][]byte{}
		total := 0
		for f, b := range t.in.PersonSecrets[key] {
			data[sanitizeKey(f)] = b
			total += len(f) + len(b)
		}
		if total > MaxObject-16<<10 {
			return refused("secret %s exceeds 1 MiB", name)
		}
		if err := t.addShared(&corev1.Secret{TypeMeta: metav1.TypeMeta{APIVersion: "v1", Kind: "Secret"}, ObjectMeta: meta(name, t.in.Namespace, t.labels("")), Type: corev1.SecretTypeOpaque, Data: data}); err != nil {
			return err
		}
		t.done["secret/"+name] = true
	}
	mode := int32(0o440)
	vn := "pw-" + sanitize(key)
	p.addVolume(corev1.Volume{Name: vn, VolumeSource: corev1.VolumeSource{Secret: &corev1.SecretVolumeSource{SecretName: name, DefaultMode: &mode}}})
	c.VolumeMounts = append(c.VolumeMounts, corev1.VolumeMount{Name: vn, MountPath: v.Target, ReadOnly: true})
	p.needBin = true
	return nil
}

func (p *podSpec) pvc(n string, v types.ServiceVolumeConfig, c *corev1.Container, uid int64, gid *int64) error {
	t := p.t
	if uid == 0 {
		// A root one-shot job (compat): it mounts the PVC a non-root
		// service owns (checked once every pod is translated), never
		// seeds it.
		name := PVCName(t.in.Instance, v.Source)
		if t.rootPVCs == nil {
			t.rootPVCs = map[string]string{}
		}
		t.rootPVCs[name] = n
		vn := "vol-" + sanitize(v.Source)
		if len(vn) > maxName {
			vn = "vol-" + shortHash(v.Source)
		}
		p.addVolume(corev1.Volume{Name: vn, VolumeSource: corev1.VolumeSource{PersistentVolumeClaim: &corev1.PersistentVolumeClaimVolumeSource{ClaimName: name}}})
		m := corev1.VolumeMount{Name: vn, MountPath: v.Target, ReadOnly: v.ReadOnly}
		if v.Volume != nil && v.Volume.Subpath != "" {
			m.SubPath = v.Volume.Subpath
		}
		c.VolumeMounts = append(c.VolumeMounts, m)
		return nil
	}
	if uid < 1 {
		// The PVC's owner is the service's uid (K3).
		return refused("service %s mounts a volume but has no numeric user", n)
	}
	g := uid
	if gid != nil {
		g = *gid
	}
	name := PVCName(t.in.Instance, v.Source)
	if !t.done["pvc/"+name] {
		if err := t.claim("pvc", name, "volume "+v.Source); err != nil {
			return err
		}
		ann := map[string]string{AnnotationUID: strconv.FormatInt(uid, 10), AnnotationGID: strconv.FormatInt(g, 10), AnnotationMode: "0750"}
		sc := StorageClassApps
		pvc := &corev1.PersistentVolumeClaim{TypeMeta: metav1.TypeMeta{APIVersion: "v1", Kind: "PersistentVolumeClaim"},
			ObjectMeta: metav1.ObjectMeta{Name: name, Namespace: t.in.Namespace, Labels: map[string]string{LabelInstance: t.in.Instance, LabelVolume: sanitizeLabel(v.Source)}, Annotations: ann},
			Spec: corev1.PersistentVolumeClaimSpec{AccessModes: []corev1.PersistentVolumeAccessMode{corev1.ReadWriteOnce}, StorageClassName: &sc,
				Resources: corev1.VolumeResourceRequirements{Requests: corev1.ResourceList{corev1.ResourceStorage: resource.MustParse("1Gi")}}}}
		if err := t.addShared(pvc); err != nil {
			return err
		}
		t.done["pvc/"+name] = true
	}
	vn := "vol-" + sanitize(v.Source)
	if len(vn) > maxName {
		vn = "vol-" + shortHash(v.Source)
	}
	p.addVolume(corev1.Volume{Name: vn, VolumeSource: corev1.VolumeSource{PersistentVolumeClaim: &corev1.PersistentVolumeClaimVolumeSource{ClaimName: name}}})
	m := corev1.VolumeMount{Name: vn, MountPath: v.Target, ReadOnly: v.ReadOnly}
	if v.Volume != nil && v.Volume.Subpath != "" {
		m.SubPath = v.Volume.Subpath
	}
	c.VolumeMounts = append(c.VolumeMounts, m)
	// K4: seed the PVC from the image's directory, as Docker's copy-up.
	if v.Volume == nil || !v.Volume.NoCopy {
		p.needBin = true
		p.seeds++
		seed := corev1.Container{
			Name:            fmt.Sprintf("portcullis-seed-%d", p.seeds),
			Image:           c.Image,
			ImagePullPolicy: corev1.PullIfNotPresent,
			Command:         []string{"/portcullis-bin/hub", "seed", v.Target, "/portcullis-seed"},
			SecurityContext: seedContext(c.SecurityContext),
			VolumeMounts: []corev1.VolumeMount{
				{Name: "portcullis-bin", MountPath: "/portcullis-bin", ReadOnly: true},
				{Name: vn, MountPath: "/portcullis-seed", SubPath: m.SubPath},
			},
		}
		p.inits = append(p.inits, seed)
	}
	return nil
}

// seedContext is the seed init container's security context: the
// service's user, nothing added, no escalation, read-only root.
func seedContext(sc *corev1.SecurityContext) *corev1.SecurityContext {
	f, ro := false, true
	out := &corev1.SecurityContext{AllowPrivilegeEscalation: &f, ReadOnlyRootFilesystem: &ro, Capabilities: &corev1.Capabilities{Drop: []corev1.Capability{"ALL"}}}
	if sc != nil {
		out.RunAsUser, out.RunAsGroup = sc.RunAsUser, sc.RunAsGroup
	}
	return out
}

func (p *podSpec) bind(n string, v types.ServiceVolumeConfig, c *corev1.Container, tplPrefix string) error {
	t := p.t
	src := v.Source
	if af, ok := t.in.AppFiles[src]; ok {
		return p.appFile(n, af, v, c)
	}
	rel := strings.TrimPrefix(path.Clean(src), "./")
	if strings.HasPrefix(rel, tplPrefix) || rel+"/" == tplPrefix {
		return p.templateBind(n, strings.TrimPrefix(rel+"/", tplPrefix), v, c)
	}
	if path.IsAbs(src) && underAny(src, t.in.BindRoots) {
		dir := corev1.HostPathDirectory
		vn := "host-" + shortHash(src)
		p.addVolume(corev1.Volume{Name: vn, VolumeSource: corev1.VolumeSource{HostPath: &corev1.HostPathVolumeSource{Path: path.Clean(src), Type: &dir}}})
		c.VolumeMounts = append(c.VolumeMounts, corev1.VolumeMount{Name: vn, MountPath: v.Target, ReadOnly: v.ReadOnly})
		return nil
	}
	return refused("service %s binds a host path outside the shared-folder roots (not on Kubernetes)", n)
}

func underAny(p string, roots []string) bool {
	p = path.Clean(p)
	for _, r := range roots {
		r = path.Clean(r)
		if r != "/" && r != "." && (p == r || strings.HasPrefix(p, r+"/")) {
			return true
		}
	}
	return false
}

// templateBind mounts template files (a file or a directory below the
// template directory) from the template ConfigMap.
func (p *podSpec) templateBind(n, rel string, v types.ServiceVolumeConfig, c *corev1.Container) error {
	t := p.t
	rel = strings.TrimSuffix(rel, "/")
	if t.tplCM == "" {
		return refused("service %s binds a template file that doesn't exist", n)
	}
	if k, ok := t.tplItems[rel]; ok {
		vn := "tpl-" + shortHash(rel)
		p.addVolume(corev1.Volume{Name: vn, VolumeSource: corev1.VolumeSource{ConfigMap: &corev1.ConfigMapVolumeSource{
			LocalObjectReference: corev1.LocalObjectReference{Name: t.tplCM}, Items: []corev1.KeyToPath{{Key: k, Path: path.Base(rel)}}}}})
		c.VolumeMounts = append(c.VolumeMounts, corev1.VolumeMount{Name: vn, MountPath: v.Target, SubPath: path.Base(rel), ReadOnly: true})
		return nil
	}
	var items []corev1.KeyToPath
	prefix := rel + "/"
	if rel == "" {
		prefix = ""
	}
	for _, f := range slices.Sorted(mapKeys(t.tplItems)) {
		if r, ok := strings.CutPrefix(f, prefix); ok {
			items = append(items, corev1.KeyToPath{Key: t.tplItems[f], Path: r})
		}
	}
	if len(items) == 0 {
		return refused("service %s binds a template file that doesn't exist", n)
	}
	vn := "tpl-" + shortHash(rel+"/")
	p.addVolume(corev1.Volume{Name: vn, VolumeSource: corev1.VolumeSource{ConfigMap: &corev1.ConfigMapVolumeSource{
		LocalObjectReference: corev1.LocalObjectReference{Name: t.tplCM}, Items: items}}})
	c.VolumeMounts = append(c.VolumeMounts, corev1.VolumeMount{Name: vn, MountPath: v.Target, ReadOnly: true})
	return nil
}

// appFile mounts a data file (ConfigMap) and its secrets file (Secret)
// read-only at the bind's target directory, 0440 with the pod's fsGroup
// the service's gid, and the delivery revision as .rev (§13.7 "On
// Kubernetes"; one projected volume: the kubelet updates it atomically).
func (p *podSpec) appFile(n string, af AppFile, v types.ServiceVolumeConfig, c *corev1.Container) error {
	t := p.t
	if af.FileName == "" {
		af.FileName = af.Name + ".json"
	}
	cm := DataFileName(t.in.Instance, af.Name)
	if !t.done["configmap/"+cm] {
		if err := t.claim("configmap", cm, "data file "+af.Name); err != nil {
			return err
		}
		if len(af.Data) > MaxObject-16<<10 || len(af.Secrets) > MaxObject-16<<10 {
			return refused("data file %s exceeds 1 MiB", af.Name)
		}
		if err := t.addShared(&corev1.ConfigMap{TypeMeta: metav1.TypeMeta{APIVersion: "v1", Kind: "ConfigMap"}, ObjectMeta: meta(cm, t.in.Namespace, t.labels("")),
			BinaryData: map[string][]byte{af.FileName: af.Data}, Data: map[string]string{".rev": af.Rev}}); err != nil {
			return err
		}
		if af.Secrets != nil {
			sn := DataSecretsName(t.in.Instance, af.Name)
			if err := t.claim("secret", sn, "data file secrets "+af.Name); err != nil {
				return err
			}
			if err := t.addShared(&corev1.Secret{TypeMeta: metav1.TypeMeta{APIVersion: "v1", Kind: "Secret"}, ObjectMeta: meta(sn, t.in.Namespace, t.labels("")),
				Type: corev1.SecretTypeOpaque, Data: map[string][]byte{af.Name + ".secrets.json": af.Secrets}}); err != nil {
				return err
			}
		}
		t.done["configmap/"+cm] = true
	}
	dataMode, secMode := int32(0o440), int32(0o440)
	sources := []corev1.VolumeProjection{{ConfigMap: &corev1.ConfigMapProjection{LocalObjectReference: corev1.LocalObjectReference{Name: cm},
		Items: []corev1.KeyToPath{{Key: af.FileName, Path: af.FileName, Mode: &dataMode}, {Key: ".rev", Path: ".rev", Mode: &dataMode}}}}}
	if af.Secrets != nil {
		sources = append(sources, corev1.VolumeProjection{Secret: &corev1.SecretProjection{LocalObjectReference: corev1.LocalObjectReference{Name: DataSecretsName(t.in.Instance, af.Name)},
			Items: []corev1.KeyToPath{{Key: af.Name + ".secrets.json", Path: af.Name + ".secrets.json", Mode: &secMode}}}})
	}
	vn := "data-" + shortHash(af.Name)
	p.addVolume(corev1.Volume{Name: vn, VolumeSource: corev1.VolumeSource{Projected: &corev1.ProjectedVolumeSource{Sources: sources}}})
	c.VolumeMounts = append(c.VolumeMounts, corev1.VolumeMount{Name: vn, MountPath: v.Target, ReadOnly: true})
	p.needBin = true
	return nil
}

func (p *podSpec) finish() corev1.PodSpec {
	t := p.t
	f := false
	// Pod DNS: the compose service name resolves to this pod for the
	// instance's own pods (<pod>.<instance>--pods.<ns>.svc).
	sub := PodsServiceName(t.in.Instance)
	spec := corev1.PodSpec{
		Hostname:                      p.pod,
		Subdomain:                     sub,
		DNSConfig:                     &corev1.PodDNSConfig{Searches: []string{sub + "." + t.in.Namespace + ".svc." + ClusterDomain}},
		AutomountServiceAccountToken:  &f,
		EnableServiceLinks:            &f,
		SecurityContext:               p.sc,
		Containers:                    p.containers,
		TerminationGracePeriodSeconds: p.grace,
	}
	if p.needBin {
		ro, esc := true, false
		bin := corev1.Container{
			Name:            "portcullis-bin",
			Image:           t.in.HubImage,
			ImagePullPolicy: corev1.PullIfNotPresent,
			Command:         []string{"/usr/local/bin/hub", "seed-self", "/portcullis-bin"},
			SecurityContext: &corev1.SecurityContext{AllowPrivilegeEscalation: &esc, ReadOnlyRootFilesystem: &ro, Capabilities: &corev1.Capabilities{Drop: []corev1.Capability{"ALL"}}},
			VolumeMounts:    []corev1.VolumeMount{{Name: "portcullis-bin", MountPath: "/portcullis-bin"}},
		}
		if len(p.containers) > 0 && p.containers[0].SecurityContext != nil {
			bin.SecurityContext.RunAsUser = p.containers[0].SecurityContext.RunAsUser
			bin.SecurityContext.RunAsGroup = p.containers[0].SecurityContext.RunAsGroup
		}
		spec.InitContainers = append([]corev1.Container{bin}, p.inits...)
		p.addVolume(corev1.Volume{Name: "portcullis-bin", VolumeSource: corev1.VolumeSource{EmptyDir: &corev1.EmptyDirVolumeSource{}}})
		for i := range spec.Containers {
			spec.Containers[i].VolumeMounts = append(spec.Containers[i].VolumeMounts, corev1.VolumeMount{Name: "portcullis-bin", MountPath: "/portcullis-bin", ReadOnly: true})
		}
	}
	sort.SliceStable(p.volumes, func(i, j int) bool { return p.volumes[i].Name < p.volumes[j].Name })
	spec.Volumes = p.volumes
	// A pod with a host path: no container may be root or gain
	// privilege (no setuid binary or device node lands in a shared
	// folder).
	if slices.ContainsFunc(spec.Volumes, func(v corev1.Volume) bool { return v.HostPath != nil }) {
		t, f := true, false
		harden := func(cs []corev1.Container) {
			for i := range cs {
				if cs[i].SecurityContext == nil {
					cs[i].SecurityContext = &corev1.SecurityContext{}
				}
				cs[i].SecurityContext.RunAsNonRoot = &t
				cs[i].SecurityContext.AllowPrivilegeEscalation = &f
			}
		}
		harden(spec.Containers)
		harden(spec.InitContainers)
		// The image's /etc/group adds nothing (no group 0 through it).
		if spec.SecurityContext == nil {
			spec.SecurityContext = &corev1.PodSecurityContext{}
		}
		strict := corev1.SupplementalGroupsPolicyStrict
		spec.SecurityContext.SupplementalGroupsPolicy = &strict
	}
	return spec
}

// ClusterDomain is the cluster's DNS domain (k3s and kubeadm default).
const ClusterDomain = "cluster.local"

// PodsName is the compose name / alias the pod-DNS Service takes
// (<instance>--pods): reserved on Kubernetes.
const PodsName = "pods"

// PodsServiceName is the instance's headless Service <instance>--pods:
// every pod's subdomain, so <compose service>.<instance>--pods.<ns>.svc
// names the pod. A bare <instance> name could answer another instance's
// short-name lookup through the namespace search domain.
func PodsServiceName(instance string) string { return joinName(instance, PodsName, "") }

// podsService is the headless Service PodsServiceName selecting the
// instance's pods, ready or not (a name resolves while its pod starts,
// as on Docker).
func (t *translator) podsService() (*unstructured.Unstructured, error) {
	name := PodsServiceName(t.in.Instance)
	if err := t.claim("service", name, "the instance's pod DNS"); err != nil {
		return nil, err
	}
	sel := map[string]string{LabelInstance: t.in.Instance}
	svc := &corev1.Service{TypeMeta: metav1.TypeMeta{APIVersion: "v1", Kind: "Service"}, ObjectMeta: meta(name, t.in.Namespace, map[string]string{LabelInstance: t.in.Instance}),
		Spec: corev1.ServiceSpec{ClusterIP: corev1.ClusterIPNone, Selector: sel, PublishNotReadyAddresses: true}}
	return toUnstructured(svc)
}

// companionAliasRe: a companion's gate alias (templates.MCPAlias's
// form, companion names as templates.companionNameRe allows).
var companionAliasRe = regexp.MustCompile(`^portcullis-mcp-([a-z0-9-]+)--([a-z][a-z0-9]*(-[a-z0-9]+)*)$`)

// companionServices: each companion's ClusterIP Service named its gate
// alias, selecting the pod of its compose service, on its port (mcp-gate
// dials http://<alias>:<port>; core resolves the apps namespace for it);
// the ports join CompanionPorts (the mcp-gate ingress rule). Anything
// that isn't this instance's alias of one of its services is refused.
func (t *translator) companionServices(podOf map[string]string) ([]*unstructured.Unstructured, error) {
	if len(t.in.Companions) == 0 {
		return nil, nil
	}
	ports := map[string][]int{}
	for k, v := range t.in.CompanionPorts {
		ports[k] = append([]int{}, v...)
	}
	var out []*unstructured.Unstructured
	for _, c := range t.in.Companions {
		m := companionAliasRe.FindStringSubmatch(c.Alias)
		if m == nil || m[1] != t.in.Instance || len(c.Alias) > maxName {
			return nil, refused("companion alias %q isn't portcullis-mcp-%s--<companion>", c.Alias, t.in.Instance)
		}
		pod, ok := podOf[c.Service]
		if !ok {
			return nil, refused("companion %s: service %s is not a compose service", m[2], c.Service)
		}
		if c.Port <= 0 || c.Port > 65535 {
			return nil, refused("companion %s: port %d", m[2], c.Port)
		}
		if err := t.claim("service", c.Alias, "companion "+m[2]); err != nil {
			return nil, err
		}
		if !slices.Contains(ports[c.Service], c.Port) {
			ports[c.Service] = append(ports[c.Service], c.Port)
		}
		svc := &corev1.Service{TypeMeta: metav1.TypeMeta{APIVersion: "v1", Kind: "Service"}, ObjectMeta: meta(c.Alias, t.in.Namespace, t.labels(pod)),
			Spec: corev1.ServiceSpec{Type: corev1.ServiceTypeClusterIP, Selector: t.labels(pod),
				Ports: []corev1.ServicePort{{Name: "tcp-" + strconv.Itoa(c.Port), Port: int32(c.Port), TargetPort: intstr.FromInt32(int32(c.Port)), Protocol: corev1.ProtocolTCP}}}}
		u, err := toUnstructured(svc)
		if err != nil {
			return nil, err
		}
		out = append(out, u)
	}
	t.in.CompanionPorts = ports
	return out, nil
}

// clusterService is pod's ClusterIP Service <instance>--<pod> (contract
// §11.2: what the IngressRoutes and mcp-gate address): every port its
// members serve — Traefik's loadbalancer ports, the AI companion ports,
// expose and the published ports' targets. No port, no Service; the
// clusterIP is always allocated (never set).
func (t *translator) clusterService(pod string, names []string, podOf map[string]string, routed map[string][]int) (*unstructured.Unstructured, error) {
	return t.podService(ObjectName(t.in.Instance, pod), "the Service of "+pod, pod, names, podOf, routed)
}

// podService is a ClusterIP Service name selecting pod on every port its
// members serve (nil: no port).
func (t *translator) podService(name, from, pod string, names []string, podOf map[string]string, routed map[string][]int) (*unstructured.Unstructured, error) {
	type key struct {
		port  int
		proto corev1.Protocol
	}
	seen := map[key]bool{}
	var ports []key
	add := func(port int, proto corev1.Protocol) {
		if k := (key{port, proto}); port > 0 && port <= 65535 && !seen[k] {
			seen[k] = true
			ports = append(ports, k)
		}
	}
	for _, n := range names {
		if podOf[n] != pod {
			continue
		}
		sv := t.in.Model.Services[n]
		for _, p := range routed[n] {
			add(p, corev1.ProtocolTCP)
		}
		for _, p := range t.in.CompanionPorts[n] {
			add(p, corev1.ProtocolTCP)
		}
		for _, e := range sv.Expose {
			num, proto, _ := strings.Cut(e, "/")
			port, err := strconv.Atoi(num)
			if err != nil {
				return nil, refused("service %s exposes something other than a single port (not on Kubernetes)", n)
			}
			pr := corev1.ProtocolTCP
			if strings.EqualFold(proto, "udp") {
				pr = corev1.ProtocolUDP
			}
			add(port, pr)
		}
		for _, sp := range sv.Ports {
			pr := corev1.ProtocolTCP
			if strings.EqualFold(sp.Protocol, "udp") {
				pr = corev1.ProtocolUDP
			}
			add(int(sp.Target), pr)
		}
	}
	if len(ports) == 0 {
		return nil, nil
	}
	slices.SortFunc(ports, func(a, b key) int {
		if a.port != b.port {
			return a.port - b.port
		}
		return strings.Compare(string(a.proto), string(b.proto))
	})
	if err := t.claim("service", name, from); err != nil {
		return nil, err
	}
	svc := &corev1.Service{TypeMeta: metav1.TypeMeta{APIVersion: "v1", Kind: "Service"}, ObjectMeta: meta(name, t.in.Namespace, t.labels(pod)),
		Spec: corev1.ServiceSpec{Type: corev1.ServiceTypeClusterIP, Selector: t.labels(pod)}}
	for _, k := range ports {
		svc.Spec.Ports = append(svc.Spec.Ports, corev1.ServicePort{Name: strings.ToLower(string(k.proto)) + "-" + strconv.Itoa(k.port),
			Port: int32(k.port), TargetPort: intstr.FromInt32(int32(k.port)), Protocol: k.proto})
	}
	u, err := toUnstructured(svc)
	if err != nil {
		return nil, err
	}
	return u, checkSize(u)
}

// servicePorts are the LoadBalancer Services of a pod's published ports
// (one per published port; lan_only → the Local networks as source
// ranges, no Service at all without any).
func (t *translator) servicePorts(pod string, members []string) ([]*unstructured.Unstructured, error) {
	var out []*unstructured.Unstructured
	for _, n := range members {
		for _, sp := range t.in.Model.Services[n].Ports {
			pub, err := strconv.Atoi(sp.Published)
			if err != nil || pub <= 0 {
				continue
			}
			// The binding is kept, never widened: the wildcard is a
			// LoadBalancer, loopback no Service at all, any other
			// address refused (compat's reason).
			switch hip := strings.Trim(sp.HostIP, "[]"); {
			case hip == "" || hip == "0.0.0.0" || hip == "::":
			case isLoopback(hip):
				continue
			default:
				return nil, refused("service %s publishes %d on a specific address (not on Kubernetes)", n, pub)
			}
			proto := corev1.ProtocolTCP
			if strings.EqualFold(sp.Protocol, "udp") {
				proto = corev1.ProtocolUDP
			}
			name := joinName(t.in.Instance, fmt.Sprintf("%s-%d-%s", pod, pub, strings.ToLower(string(proto))), "")
			if err := t.claim("service", name, fmt.Sprintf("port %d/%s of %s", pub, proto, n)); err != nil {
				return nil, err
			}
			f := false
			svc := &corev1.Service{TypeMeta: metav1.TypeMeta{APIVersion: "v1", Kind: "Service"}, ObjectMeta: meta(name, t.in.Namespace, t.labels(pod)),
				Spec: corev1.ServiceSpec{
					Type:                          corev1.ServiceTypeLoadBalancer,
					ExternalTrafficPolicy:         corev1.ServiceExternalTrafficPolicyLocal,
					AllocateLoadBalancerNodePorts: &f,
					Selector:                      t.labels(pod),
					Ports:                         []corev1.ServicePort{{Name: strings.ToLower(string(proto)) + "-" + strconv.Itoa(pub), Port: int32(pub), TargetPort: intstr.FromInt32(int32(sp.Target)), Protocol: proto}},
				}}
			if t.in.LanOnly[pub] {
				var ranges []string
				for _, r := range t.in.Settings.LocalNetworks {
					if !strings.Contains(r, ":") {
						ranges = append(ranges, r)
					}
				}
				if len(ranges) == 0 {
					return nil, refused("service %s publishes port %d for the local networks only, and no (IPv4) Local networks are set", n, pub)
				}
				svc.Spec.LoadBalancerSourceRanges = ranges
			}
			u, err := toUnstructured(svc)
			if err != nil {
				return nil, err
			}
			out = append(out, u)
		}
	}
	return out, nil
}

// sanitizeLabel is s as a label value (≤ 63, alphanumerics, "-", "_",
// "."; starting and ending alphanumeric).
func sanitizeLabel(s string) string {
	s = strings.Map(func(r rune) rune {
		if r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '-' || r == '_' || r == '.' {
			return r
		}
		return '_'
	}, s)
	if len(s) > maxName {
		s = s[:maxName]
	}
	return strings.Trim(s, "-_.")
}

func isLoopback(ip string) bool {
	a, err := netip.ParseAddr(ip)
	return err == nil && a.IsLoopback()
}

// Placement and requests (contract §3.4, §20.6).

// DefaultCPURequest is every app container's CPU request (no CPU limit:
// compose cpus / cpu_shares aren't carried).
const DefaultCPURequest = "50m"

// DefaultMemory is the memory request and limit of a service without
// mem_limit (the doctor's template_no_memory_limit names it).
const DefaultMemory = "512Mi"

// maxRunsOnNodes bounds a prefer or only choice's nodes (§20.6).
const maxRunsOnNodes = 16

// placement is an instance's rendered priority, node affinity and
// tolerations, the same on every pod of it.
type placement struct {
	class       string
	affinity    *corev1.Affinity
	tolerations []corev1.Toleration
}

// classExpr is a portcullis.io/class requirement on the small class.
func classExpr(op corev1.NodeSelectorOperator) corev1.NodeSelectorRequirement {
	return corev1.NodeSelectorRequirement{Key: LabelNodeClass, Operator: op, Values: []string{ClassSmall}}
}

// runsOnNodes are a choice's nodes checked: 1–16 distinct node names
// (label values: kubernetes.io/hostname is one), never echoed.
func runsOnNodes(nodes []string) ([]string, error) {
	if len(nodes) == 0 || len(nodes) > maxRunsOnNodes {
		return nil, refused("runs_on names %d nodes (1–%d)", len(nodes), maxRunsOnNodes)
	}
	seen := map[string]bool{}
	for _, n := range nodes {
		if n == "" || len(validation.IsValidLabelValue(n)) > 0 || validation.IsDNS1123Subdomain(n) != nil {
			return nil, refused("runs_on names a node that isn't a node name")
		}
		if seen[n] {
			return nil, refused("runs_on names a node twice")
		}
		seen[n] = true
	}
	return slices.Sorted(slices.Values(nodes)), nil
}

// place renders in's Availability and HA mode (refused when the
// availability isn't one §20.6 allows: the API refuses it first).
func place(in Input) (placement, error) {
	a := in.Availability
	var pl placement
	switch p := a.PriorityOrDefault(); p {
	case runtime.PriorityCritical, runtime.PriorityHigh, runtime.PriorityNormal, runtime.PriorityLow:
		pl.class = PriorityClassName(p)
	default:
		// portcullis-core is core's only (ruling I5); nothing else exists.
		return pl, refused("priority must be critical, high, normal or low")
	}
	var r runtime.RunsOn
	if a != nil {
		r = a.RunsOn
	}
	notSmall := corev1.NodeSelectorTerm{MatchExpressions: []corev1.NodeSelectorRequirement{classExpr(corev1.NodeSelectorOpNotIn)}}
	var required []corev1.NodeSelectorTerm
	var preferred []corev1.PreferredSchedulingTerm
	small := false
	switch a.ModeOrDefault() {
	case runtime.RunsOnAnywhere:
		if r.Class != "" || r.Site != "" || len(r.Nodes) > 0 || len(r.Small) > 0 {
			return pl, refused("runs_on anywhere takes no class, site or nodes")
		}
		required = []corev1.NodeSelectorTerm{notSmall}
	case runtime.RunsOnPrefer:
		n := 0
		for _, set := range []bool{r.Class != "", r.Site != "", len(r.Nodes) > 0} {
			if set {
				n++
			}
		}
		if n != 1 {
			return pl, refused("runs_on prefer takes exactly one of class, site or nodes")
		}
		if len(r.Small) > 0 || r.Class == ClassSmall {
			return pl, refused("small nodes take only instances pinned to them: use Only")
		}
		var e corev1.NodeSelectorRequirement
		switch {
		case r.Class != "":
			if r.Class != "home" && r.Class != "cloud" {
				return pl, refused("runs_on prefer: class must be home or cloud")
			}
			e = corev1.NodeSelectorRequirement{Key: LabelNodeClass, Operator: corev1.NodeSelectorOpIn, Values: []string{r.Class}}
		case r.Site != "":
			if len(validation.IsValidLabelValue(r.Site)) > 0 {
				return pl, refused("runs_on prefer names a site that isn't a site name")
			}
			e = corev1.NodeSelectorRequirement{Key: LabelNodeSite, Operator: corev1.NodeSelectorOpIn, Values: []string{r.Site}}
		default:
			nodes, err := runsOnNodes(r.Nodes)
			if err != nil {
				return pl, err
			}
			e = corev1.NodeSelectorRequirement{Key: LabelHostname, Operator: corev1.NodeSelectorOpIn, Values: nodes}
		}
		required = []corev1.NodeSelectorTerm{notSmall}
		preferred = []corev1.PreferredSchedulingTerm{{Weight: 100, Preference: corev1.NodeSelectorTerm{MatchExpressions: []corev1.NodeSelectorRequirement{e}}}}
	case runtime.RunsOnOnly:
		if r.Class != "" || r.Site != "" {
			return pl, refused("runs_on only takes nodes, and no class or site")
		}
		if len(r.Nodes) == 0 {
			return pl, refused("runs_on only takes nodes, and no class or site")
		}
		nodes, err := runsOnNodes(r.Nodes)
		if err != nil {
			return pl, err
		}
		var big, sm []string
		for _, n := range nodes {
			if slices.Contains(r.Small, n) {
				sm = append(sm, n)
			} else {
				big = append(big, n)
			}
		}
		for _, n := range r.Small {
			if !slices.Contains(nodes, n) {
				return pl, refused("runs_on only: a small node isn't one of the chosen nodes")
			}
		}
		if len(big) > 0 {
			required = append(required, corev1.NodeSelectorTerm{MatchExpressions: []corev1.NodeSelectorRequirement{
				{Key: LabelHostname, Operator: corev1.NodeSelectorOpIn, Values: big}, classExpr(corev1.NodeSelectorOpNotIn)}})
		}
		if len(sm) > 0 {
			required = append(required, corev1.NodeSelectorTerm{MatchExpressions: []corev1.NodeSelectorRequirement{
				{Key: LabelHostname, Operator: corev1.NodeSelectorOpIn, Values: sm}, classExpr(corev1.NodeSelectorOpIn)}})
			small = true
		}
	default:
		return pl, refused("runs_on mode must be anywhere, prefer or only")
	}
	pl.affinity = &corev1.Affinity{NodeAffinity: &corev1.NodeAffinity{
		RequiredDuringSchedulingIgnoredDuringExecution:  &corev1.NodeSelector{NodeSelectorTerms: required},
		PreferredDuringSchedulingIgnoredDuringExecution: preferred,
	}}
	if in.Settings.HA {
		secs := int64(HATolerationSeconds)
		for _, k := range []string{corev1.TaintNodeNotReady, corev1.TaintNodeUnreachable} {
			pl.tolerations = append(pl.tolerations, corev1.Toleration{Key: k, Operator: corev1.TolerationOpExists, Effect: corev1.TaintEffectNoExecute, TolerationSeconds: &secs})
		}
	}
	if small {
		pl.tolerations = append(pl.tolerations, corev1.Toleration{Key: TaintSmall, Operator: corev1.TolerationOpEqual, Value: "true", Effect: corev1.TaintEffectNoSchedule})
	}
	return pl, nil
}

// apply sets pl and the CPU request on spec (every container, the init
// ones too; never a CPU limit).
func (pl placement) apply(spec *corev1.PodSpec) {
	spec.PriorityClassName = pl.class
	spec.Affinity = pl.affinity.DeepCopy()
	if len(pl.tolerations) > 0 {
		spec.Tolerations = slices.Clone(pl.tolerations)
	}
	cpu := resource.MustParse(DefaultCPURequest)
	for _, cs := range [][]corev1.Container{spec.InitContainers, spec.Containers} {
		for i := range cs {
			if cs[i].Resources.Requests == nil {
				cs[i].Resources.Requests = corev1.ResourceList{}
			}
			cs[i].Resources.Requests[corev1.ResourceCPU] = cpu
			delete(cs[i].Resources.Limits, corev1.ResourceCPU)
		}
	}
}

// NoMemoryLimit are the services of m without a memory limit (compose
// mem_limit, or deploy's): each runs with DefaultMemory (§3.4), what the
// doctor's template_no_memory_limit reports (Info, naming the instance).
func NoMemoryLimit(m *types.Project) []string {
	if m == nil {
		return nil
	}
	var out []string
	for _, n := range slices.Sorted(mapKeys(m.Services)) {
		if serviceMemory(m.Services[n]) == 0 {
			out = append(out, n)
		}
	}
	return out
}

// serviceMemory is s's memory limit in bytes (0 = none).
func serviceMemory(s types.ServiceConfig) int64 {
	mem := int64(s.MemLimit)
	if s.Deploy != nil && s.Deploy.Resources.Limits != nil && s.Deploy.Resources.Limits.MemoryBytes > 0 {
		mem = int64(s.Deploy.Resources.Limits.MemoryBytes)
	}
	return mem
}
