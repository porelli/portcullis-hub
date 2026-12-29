package hub

import (
	"context"
	"crypto/subtle"
	"errors"
	"log"
	"net/http"
	"net/netip"
	"slices"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/doctor"
	"github.com/portcullis/hub/internal/state"
	"github.com/portcullis/hub/internal/templates"
)

// The doctor (contract §14.5): the Hub gathers a snapshot of its state
// (doctorInputs), internal/doctor judges it. The doctor never changes
// anything; mutes are the only thing it stores.

// muteReasonMax is a mute reason's limit in characters.
const muteReasonMax = 200

// Doctor runs every registered check on the current configuration
// (enabled instances) with the stored mutes applied. 503 without Users
// & Groups (contract §14).
func (h *Hub) Doctor(ctx context.Context) (*doctor.Report, error) {
	h.mu.RLock()
	noPeople := h.people == nil
	h.mu.RUnlock()
	if noPeople {
		return nil, ErrDoctorNoPeople
	}
	in, err := h.doctorInputs(ctx)
	if err != nil {
		return nil, err
	}
	h.mu.RLock()
	mutes := make(map[string]doctor.Mute, len(h.st.DoctorMutes))
	for fp, m := range h.st.DoctorMutes {
		mutes[fp] = doctor.Mute{Reason: m.Reason, Actor: m.Actor, At: m.At, Inputs: m.Inputs}
	}
	h.mu.RUnlock()
	r := doctor.Run(in, mutes)
	h.fixHints(&r)
	h.noteRunningOps(&r)
	return &r, nil
}

// fixHints fills the per-server words of r's fixes: rebind_port's address
// hint names the port's server's Local networks (the list rebindAddress
// checks against). No choices: the Hub knows the networks, not the
// host's addresses.
func (h *Hub) fixHints(r *doctor.Report) {
	h.mu.RLock()
	defer h.mu.RUnlock()
	for i := range r.Findings {
		f := &r.Findings[i]
		for j := range f.Fixes {
			if f.Fixes[j].Kind != doctor.FixRebindPort {
				continue
			}
			p, ok := h.rebindPortLocked(*f)
			if !ok {
				continue
			}
			srv, known := h.st.Servers[p.Server]
			if p.Server != "" && (!known || srv.State == ServerRevoked) {
				continue // its Local networks are unknown (rebindAddress refuses)
			}
			hint := rebindHint(p.Server, srv, h.localNetworksOfLocked(p.Server, srv))
			for k := range f.Fixes[j].Params {
				if f.Fixes[j].Params[k].Name == "address" {
					f.Fixes[j].Params[k].Hint = hint
				}
			}
		}
	}
}

// rebindHint is rebind_port's address hint for server id (s its entry; ""
// = the primary, "this server"): "" without networks.
func rebindHint(id string, s state.Server, nets []netip.Prefix) string {
	if len(nets) == 0 {
		return ""
	}
	name := "this server"
	switch {
	case id != "" && s.Name != "":
		name = s.Name
	case id != "":
		name = "server " + id
	}
	ps := make([]string, len(nets))
	for i, n := range nets {
		ps[i] = n.String()
	}
	return "An address in " + name + "'s Local networks: " + strings.Join(ps, ", ")
}

// pathIn is u as the doctor reads it (field by field: TestPathInCopiesEveryField).
func pathIn(u PathUsage) doctor.PathIn {
	return doctor.PathIn{
		Instance: u.Instance, Server: u.Server, Key: u.Key, Label: u.Label, HostPath: u.HostPath, Service: u.Service, Mount: u.Mount,
		Access: u.Access, Source: u.Source, Folder: u.Folder, Subpath: u.Subpath, JoinsGroup: u.JoinsGroup,
		UIDEnv: u.UIDEnv, GIDEnv: u.GIDEnv, UID: u.UID, GID: u.GID, GIDs: slices.Clone(u.GIDs),
		OwnerKnown: u.OwnerKnown, Writes: u.Writes, ReadOnly: u.ReadOnly, MustOwn: u.MustOwn, Declared: u.Declared,
		Checks: slices.Clone(u.Checks), PersonTree: u.PersonTree,
	}
}

// doctorInputs gathers the doctor's inputs: the directory snapshot first
// (never under mu; unavailable = per-person rows not judged by
// membership) and the main domain's addresses (domainAddrs: cached, 2 s
// timeout; a failure = DomainErr, nothing escalates) and the AI
// companions (aiDoctorInputs: Docker outside mu), then a copy of the
// state under the read lock: paths, folders, folder_changed records,
// per-person options, published ports (portInsLocked) and the local
// networks, and the cached disk scans of the current targets with the
// enabled instances' container gids (doctorscan.go).
func (h *Hub) doctorInputs(ctx context.Context) (*doctor.Inputs, error) {
	// The backups directory is read before mu (I1: a slow disk never
	// stalls mu's writers).
	backups := h.newestBackups()
	h.mu.RLock()
	people := h.people
	h.mu.RUnlock()
	var m *directory.Membership
	if people != nil {
		var err error
		if m, err = people.Membership(ctx, time.Now().UTC()); err != nil {
			log.Printf("doctor: the directory is unavailable (%v): per-person rows not judged", err)
			m = nil
		}
	}
	// The disk scans' cache (Task 11), read before mu (a leaf lock; the
	// file is loaded on first use).
	scans, rt := h.scanEntries(), h.scanRuntime()
	// The stored hook reports (files, read before mu).
	reports := h.fileSharingReports()
	// The AI checks' inputs (Task 20): containers through Docker, never
	// under mu.
	aiIns := h.aiDoctorInputs(ctx)
	// The FIDO list's state (its own leaf lock, before mu).
	mdsIn := h.mdsProblem()
	// The DNS plans (DNS hardening): the domains service, never under mu.
	dnsPlans, dnsMain := h.dnsDoctorInputs(ctx)
	// The container engine (rootless Podman kinds): never under mu.
	engIn := h.doctorEngineIn(ctx)
	// The VPN kinds' inputs (contract §14.5): never under mu.
	vpnIn := h.doctorVPNIn(ctx, m)
	// The authenticator-app kinds' inputs (Keycloak, 10 s): never under mu.
	totpIn := h.doctorTOTPIn(ctx)
	// Keycloak's accounts outside the directory (Keycloak, 10 s): never
	// under mu; nil without the directory.
	kcAccountsIn := h.doctorKCAccountsIn(ctx, m)
	// The mail kinds' inputs (mailctl, 10 s): never under mu.
	mailIn := h.doctorMailIn(ctx, dnsPlans)
	mailOn := h.mailOn()
	// The SSH access kinds' inputs (memory and local files).
	sshIn := h.doctorSSHIn()
	// The usage kinds' inputs: the sampler's cache, never the engine.
	usageIn := h.usageDoctorIn()
	storageIn := h.storageDoctorIn()
	// The HA kinds' inputs (nodeadm, the front door, the models, the port
	// dials): never under mu; nil off Kubernetes.
	haIn, api := h.doctorHAIn(ctx)
	// The readiness probe's reserved name in LLDAP (Kubernetes only: the
	// probe is the chart's; m's users are lowercase, LLDAP's names too).
	if haIn != nil && m != nil {
		_, haIn.LLDAPReadinessUser = m.Users[doctor.LLDAPReadinessUser]
	}
	addrs, derr := h.domainAddrs(ctx)
	if derr != nil {
		log.Printf("doctor: couldn't resolve %s (%v): exposure not checked against its addresses", h.cfg.Domain, derr)
	}

	h.mu.RLock()
	defer h.mu.RUnlock()
	in := &doctor.Inputs{Now: time.Now().UTC(), BindRoots: slices.Clone(h.bindRoots),
		Domain: h.cfg.Domain, DomainAddrs: addrs, DomainErr: derr != nil,
		LocalNetworks: h.localNetworksLocked(), ServerLocalNetworks: h.serverLocalNetworksLocked(), ServerBindRoots: h.serverBindRootsLocked(), NotLocal: h.tunnelRangesLocked(), Ports: h.portInsLocked(), AI: aiIns, SignInMDS: mdsIn,
		DNS: dnsPlans, DNSMain: dnsMain, Engine: engIn, VPN: vpnIn, Kube: h.doctorKubeIn(ctx), Mesh: h.doctorMeshIn(), Published: h.doctorPublishedIn(), SignInTOTP: totpIn, SignInAccounts: kcAccountsIn, Mail: mailIn, SSH: sshIn, Servers: h.serversDoctorInLocked(backups), Usage: usageIn, Storage: storageIn, HA: haIn}
	if in.Kube != nil && api != nil {
		in.Kube.APIPublic, in.Kube.APIUnchecked = api.public, api.unchecked
	}
	in.MailSendersUnwired = h.mailSendersUnwiredLocked(mailOn)
	in.Databases = h.doctorDatabasesLocked()
	in.Updates = h.doctorUpdatesLocked()
	for _, u := range h.pathUsagesLocked() {
		in.Paths = append(in.Paths, pathIn(u))
	}
	in.Scans, in.Runtime = h.doctorScansLocked(scans, rt)
	ids := make([]string, 0, len(h.st.Folders))
	for id := range h.st.Folders {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	for _, id := range ids {
		f := h.st.Folders[id]
		fi := doctor.FolderIn{ID: id, Server: f.Server, Name: f.Name, Path: f.Path, GID: f.GID}
		if f.LastApply != nil {
			at := f.LastApply.At
			fi.LastApply = &at
		}
		for _, p := range in.Paths {
			if p.Folder == id {
				fi.Uses = append(fi.Uses, p)
			}
		}
		in.Folders = append(in.Folders, fi)
	}
	// folder_changed records: the instance was taken down (often left
	// disabled by the refused enable), so they are judged whatever its
	// enabled flag.
	for _, l := range h.st.FolderChanged {
		for _, c := range l {
			in.Changes = append(in.Changes, doctor.ChangeIn{Instance: c.Instance, Key: c.Key, Folder: c.Folder, Subpath: c.Subpath, Detail: c.Detail, At: c.At})
		}
	}
	sort.Slice(in.Changes, func(i, j int) bool {
		if in.Changes[i].Instance != in.Changes[j].Instance {
			return in.Changes[i].Instance < in.Changes[j].Instance
		}
		return in.Changes[i].Key < in.Changes[j].Key
	})
	for i := range h.instances {
		t := &h.instances[i]
		if !h.st.IsEnabled(t.ID) {
			continue
		}
		in.Person = append(in.Person, h.personInputsLocked(t, m)...)
	}
	// Credentials whose holder's account can't be verified (F31: an
	// empty uuid; Task 11's unverifiable_account).
	if m != nil {
		in.Unverifiable = unverifiableCredentials(m, h.st.Credentials, h.credentialTemplatesLocked())
	}
	// File sharing (Task 11): the canary's holders, per-person trees,
	// hook reports, an empty Local networks, slots served to nobody.
	in.FileSharing = h.fileSharingInputsLocked(m, in.Paths, reports)
	in.Records = h.recordInputsLocked()
	return in, nil
}

// personInputsLocked are t's per-person options with their bound rows
// (unbound placeholder rows grant nothing and are left out, plan 1 P7);
// m nil: Exists true and Members -1 (unknown). Caller holds mu (read).
func (h *Hub) personInputsLocked(t *templates.Template, m *directory.Membership) []doctor.PersonIn {
	var out []doctor.PersonIn
	var pop *Population
	opts := t.Manifest.Options()
	for i := range opts {
		o := &opts[i]
		if o.EffectiveScope() != templates.ScopePerson {
			continue
		}
		if m != nil && pop == nil {
			p := h.populationLocked(t, m)
			pop = &p
		}
		pc := h.personConfigLocked(t, o.Key)
		pi := doctor.PersonIn{Instance: t.ID, Key: o.Key, Label: o.Label}
		if pc.Default != nil && o.Type != templates.TypeSecret {
			pi.DefaultDisplay = h.kinds.Display(o, pc.Default)
		}
		for _, c := range o.Checks {
			if c.Kind == templates.CheckRequiresGroupValue {
				c := c
				pi.Requires = &c
			}
		}
		for _, r := range pc.Rows {
			ri := doctor.RowIn{Group: r.Group, GroupID: r.GroupID, Exists: true, Members: -1}
			if m != nil {
				g, ok := m.Groups[r.Group]
				ri.Exists = ok && g.ID == r.GroupID
				ri.Members = 0
				if ri.Exists {
					for _, p := range pop.People {
						if p.Groups[r.Group] == r.GroupID {
							ri.Members++
						}
					}
				}
			}
			pi.Rows = append(pi.Rows, ri)
		}
		out = append(out, pi)
	}
	return out
}

// MuteFinding mutes the current finding fp with reason (non-empty, at
// most 200 characters, one line): 400 / 404 for an unknown fp. token is
// the finding's token as the admin saw it (required, 400): another
// current token is 409, the finding changed since (H8: a mute never hides
// a finding the admin didn't see). The mute keeps the finding's inputs
// digest: it lapses when they change. Audited doctor.mute (detail: the
// reason).
func (h *Hub) MuteFinding(ctx context.Context, fp, reason string, actor directory.Actor, token string) error {
	err := h.muteFinding(ctx, fp, reason, actor, token)
	h.invalidateNavDoctor()
	h.auditDoctor(actor, "doctor.mute", fp, firstRunes(strings.TrimSpace(reason), muteReasonMax), err)
	return err
}

func (h *Hub) muteFinding(ctx context.Context, fp, reason string, actor directory.Actor, token string) error {
	reason = strings.TrimSpace(reason)
	switch {
	case actor.User == "":
		return statusErr(http.StatusUnauthorized, "a mute needs a signed-in admin")
	case reason == "":
		return statusErr(http.StatusBadRequest, "a mute needs a reason")
	case utf8.RuneCountInString(reason) > muteReasonMax:
		return statusErr(http.StatusBadRequest, "the reason is longer than %d characters", muteReasonMax)
	case templates.HasControlChars(reason) || !utf8.ValidString(reason):
		return statusErr(http.StatusBadRequest, "the reason must be one line of text")
	case token == "":
		return statusErr(http.StatusBadRequest, "a mute needs the finding's token (from the doctor's report)")
	}
	r, err := h.Doctor(ctx)
	if err != nil {
		return err
	}
	var found *doctor.Finding
	for i := range r.Findings {
		if r.Findings[i].FP == fp {
			found = &r.Findings[i]
		}
	}
	if found == nil {
		return statusErr(http.StatusNotFound, "no finding %s", clip(fp, 32))
	}
	if subtle.ConstantTimeCompare([]byte(found.Token), []byte(token)) != 1 {
		return statusErr(http.StatusConflict, "the finding changed since you saw it: run the doctor again and check it before muting")
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	prev, had := h.st.DoctorMutes[fp]
	if h.st.DoctorMutes == nil {
		h.st.DoctorMutes = map[string]state.DoctorMute{}
	}
	h.st.DoctorMutes[fp] = state.DoctorMute{Reason: reason, Actor: actor.User, At: time.Now().UTC(), Inputs: found.Inputs}
	if err := h.saveStateLocked(); err != nil {
		if had {
			h.st.DoctorMutes[fp] = prev
		} else {
			delete(h.st.DoctorMutes, fp)
		}
		return err
	}
	return nil
}

// UnmuteFinding removes fp's mute (404 when it has none). Audited
// doctor.unmute.
func (h *Hub) UnmuteFinding(fp string, actor directory.Actor) error {
	var err error
	if actor.User == "" {
		err = statusErr(http.StatusUnauthorized, "an unmute needs a signed-in admin")
	} else {
		err = h.unmuteFinding(fp)
	}
	h.invalidateNavDoctor()
	h.auditDoctor(actor, "doctor.unmute", fp, "", err)
	return err
}

func (h *Hub) unmuteFinding(fp string) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	prev, ok := h.st.DoctorMutes[fp]
	if !ok {
		return statusErr(http.StatusNotFound, "finding %s isn't muted", clip(fp, 32))
	}
	delete(h.st.DoctorMutes, fp)
	if err := h.saveStateLocked(); err != nil {
		h.st.DoctorMutes[fp] = prev
		return err
	}
	return nil
}

// auditDoctor writes a doctor.* audit entry (after mu; refusals
// "refused").
func (h *Hub) auditDoctor(actor directory.Actor, action, fp, detail string, err error) {
	h.mu.RLock()
	a := h.audit
	h.mu.RUnlock()
	if a == nil {
		return
	}
	e := directory.AuditEntry{Actor: actor.User, Via: actor.Via, Client: actor.Client, Action: action, Target: clip(fp, 32), Detail: actor.AuditDetail(detail), Result: "ok"}
	if err != nil {
		e.Result, e.Error = "error", err.Error()
		var se *StatusError
		if errors.As(err, &se) && se.Status < 500 {
			e.Result = "refused"
		}
	}
	if aerr := a.Append(e); aerr != nil {
		log.Printf("audit: %v", aerr)
	}
}

// firstRunes is s's first n characters.
func firstRunes(s string, n int) string {
	i := 0
	for j := range s {
		if i == n {
			return s[:j]
		}
		i++
	}
	return s
}
