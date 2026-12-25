package hub

import (
	"fmt"
	"reflect"
	"regexp"
	"slices"
	"sort"
	"strings"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/lldap"
	"github.com/portcullis/hub/internal/mailprovider"
	"github.com/portcullis/hub/internal/state"
)

// MailUsersGroup is the Hub-managed group whose members get a mailbox
// (contract §19.6).
const MailUsersGroup = "mail_users"

// mailNeverAccount: the LLDAP admin user never gets a mailbox (the Hub's
// service account isn't in the Membership at all).
const mailNeverAccount = "admin"

// mailSenderUserPrefix starts every mail sender's username (§19.14):
// never a person's mailbox.
const mailSenderUserPrefix = "portcullis-"

// localPartRe: a group name usable as a list's local part.
var localPartRe = regexp.MustCompile(`^[a-z0-9]([a-z0-9._-]{0,62}[a-z0-9])?$`)

// MailBuildInput is everything BuildMailState reads.
type MailBuildInput struct {
	Membership *directory.Membership
	Settings   state.MailSettings
	// MainDomain is Portcullis's main domain; CoreOn PORTCULLIS_MAIL=on.
	MainDomain string
	CoreOn     bool
	// DNSSEC: domain → its zone's DNSSEC state ("" or absent: unknown).
	DNSSEC        map[string]string
	LocalNetworks []string
	Generation    int
	// MailHostname is MAIL_HOSTNAME; ClientIPRewritten and
	// SubmissionLANOnly come from core.env (contract §19.5).
	MailHostname      string
	ClientIPRewritten bool
	SubmissionLANOnly bool
	// Senders are the app mail senders and Portcullis's own (§19.14;
	// their addresses are set here, on the primary domain).
	Senders []mailprovider.Sender
}

// MailState v2's duration defaults (Settings → Mail, contract §19.9).
const (
	defaultDKIMRotate      = "4320h"
	defaultFormerRetention = "720h"
)

// mailDomainState is name's mail state from the settings: on, draining or
// off. The main domain is on while core mail is on, unless an entry turns
// it off; an added domain only by its entry.
func mailDomainState(st state.MailSettings, main string, coreOn bool, name string) string {
	name = strings.ToLower(name)
	d, ok := st.Domains[name]
	switch {
	case ok && d.Draining:
		return mailprovider.MailDraining
	case ok && d.Enabled:
		return mailprovider.MailOn
	case !ok && coreOn && name == strings.ToLower(main):
		return mailprovider.MailOn
	}
	return mailprovider.MailOff
}

// mailPrimary is the primary domain ("" = the main domain).
func mailPrimary(st state.MailSettings, main string) string {
	if st.PrimaryDomain != "" {
		return strings.ToLower(st.PrimaryDomain)
	}
	return strings.ToLower(main)
}

// BuildMailState is the MailState document for a membership and the
// settings (pure). nil when there is no document to send: core mail off,
// or the primary domain isn't a mail domain. notes say what was left out
// and why (the caller logs them once): a person without a uuid, a
// reserved username, an alias or list mailctl would refuse. Left out
// means fewer addresses, never a refused document.
func BuildMailState(in MailBuildInput) (*mailprovider.MailState, []string) {
	if !in.CoreOn {
		return nil, []string{"core mail is off"}
	}
	st, m := in.Settings, in.Membership
	main := strings.ToLower(in.MainDomain)
	primary := mailPrimary(st, main)
	var notes []string
	note := func(f string, a ...any) { notes = append(notes, fmt.Sprintf(f, a...)) }

	// Domains: the main one, then the added ones by name; retired ones
	// aren't sent.
	names := []string{main}
	for n := range st.Domains {
		if n = strings.ToLower(n); n != main {
			names = append(names, n)
		}
	}
	sort.Strings(names[1:])
	clientIP := mailprovider.ClientIPPreserved
	if in.ClientIPRewritten {
		clientIP = mailprovider.ClientIPRewritten
	}
	doc := &mailprovider.MailState{Version: mailprovider.StateVersion, Generation: in.Generation, PrimaryDomain: primary,
		MailHostname: in.MailHostname, ClientIP: clientIP, SubmissionLANOnly: in.SubmissionLANOnly,
		DKIMRotate: mailDuration(st.DKIMRotate, defaultDKIMRotate), FormerRetention: mailDuration(st.FormerRetention, defaultFormerRetention),
		TLS:     mailprovider.StateTLS{SPKISHA256: append([]string{}, st.TLS.SPKISHA256...)},
		Domains: []mailprovider.Domain{}, Accounts: []mailprovider.Account{}, Aliases: []mailprovider.Alias{}, Lists: []mailprovider.List{},
		Postmaster: []string{}, LocalNetworks: append([]string{}, in.LocalNetworks...),
		Limits: mailprovider.Limits{RecipientsPerHour: st.Limits.RecipientsPerHour, RecipientsPerDay: st.Limits.RecipientsPerDay},
		Spam: mailprovider.Spam{RejectScore: st.Spam.RejectScore, JunkScore: st.Spam.JunkScore,
			DNSBL: mailprovider.DNSBL{Spamhaus: st.Spam.Spamhaus, Spamcop: st.Spam.Spamcop, Barracuda: st.Spam.Barracuda},
			Allow: append([]string{}, st.Spam.Allow...), Block: append([]string{}, st.Spam.Block...)}}
	if r := st.Relay; r != nil {
		doc.Relay = &mailprovider.Relay{Host: r.Host, Port: r.Port, Username: r.Username, SPFInclude: r.SPFInclude}
	}
	live := map[string]bool{} // on or draining: addresses live there
	for _, n := range names {
		s := mailDomainState(st, main, in.CoreOn, n)
		e, ok := st.Domains[n]
		if s == mailprovider.MailOff && (!ok || e.Retired) {
			continue
		}
		dmarc := "reject"
		if e.HadMailRecords {
			dmarc = "none"
		}
		dnssec := in.DNSSEC[n]
		if dnssec == "" {
			dnssec = "unknown"
		}
		doc.Domains = append(doc.Domains, mailprovider.Domain{Name: n, DMARCStart: dmarc, DMARCFloor: mailDMARCFloor(st, n, dmarc), Mail: s, DNSSEC: dnssec})
		if s != mailprovider.MailOff {
			live[n] = true
		}
	}
	if !live[primary] {
		return nil, append(notes, fmt.Sprintf("the primary mail domain %s isn't on: no document", primary))
	}
	if m == nil {
		return nil, append(notes, "no directory")
	}
	inGroup := func(u, g string) bool {
		_, ok := m.Users[u][g]
		return ok && !m.Expired[u][g]
	}
	reserved := func(local string) bool { return slices.Contains(mailprovider.ReservedLocalParts, local) }
	used := map[string]string{}

	// Accounts: mail_users' members (a membership that has expired
	// doesn't count), never the LLDAP admin user.
	accounts := map[string]bool{}
	members := append([]string{}, m.Groups[MailUsersGroup].Members...)
	sort.Strings(members)
	for _, u := range members {
		u = strings.ToLower(u)
		switch {
		case u == mailNeverAccount || !inGroup(u, MailUsersGroup):
			continue
		case m.UUIDs[u] == "":
			note("mail: %s has no LLDAP uuid: left out of mail", u)
			continue
		case reserved(u) || !lldap.ValidUsername(u):
			note("mail: the username %s is reserved for mail: left out of mail", u)
			continue
		case strings.HasPrefix(u, mailSenderUserPrefix):
			// portcullis-* are the mail senders' (§19.14): a sender wins.
			note("mail: the username %s is reserved for the mail senders: left out of mail", u)
			continue
		}
		addrs := []string{u + "@" + primary}
		for _, d := range doc.Domains {
			if d.Name == primary || !live[d.Name] {
				continue
			}
			groups := st.Domains[d.Name].Groups
			// The main domain as a second domain: everyone, unless it has
			// groups; an added domain: its groups' members only.
			ok := d.Name == main && len(groups) == 0
			for _, g := range groups {
				ok = ok || inGroup(u, g)
			}
			if ok {
				addrs = append(addrs, u+"@"+d.Name)
			}
		}
		for _, a := range addrs {
			used[a] = u
		}
		accounts[u] = true
		doc.Accounts = append(doc.Accounts, mailprovider.Account{Username: u, UUID: m.UUIDs[u], DisplayName: m.DisplayNames[u], Addresses: addrs, QuotaBytes: mailQuota(st, m, u)})
	}
	// Senders (§19.14): never a person's username, uuid or address (the
	// person wins: the sender is left out). Always present, never null.
	senders := []mailprovider.Sender{}
	uuidUsed := map[string]bool{}
	for _, a := range doc.Accounts {
		uuidUsed[a.UUID] = true
	}
	for _, s := range in.Senders {
		addr := s.Username + "@" + primary
		switch {
		case accounts[s.Username] || uuidUsed[s.UUID] || used[addr] != "":
			note("mail: the sender %s collides with a person's mail account: left out", s.Username)
			continue
		}
		uuidUsed[s.UUID] = true
		used[addr] = "the sender " + s.Username
		senders = append(senders, mailprovider.Sender{Username: s.Username, UUID: s.UUID, Address: addr})
	}
	doc.Senders = &senders
	// addrOK: addr is on a live mail domain, not reserved and unused.
	addrOK := func(addr, what string) bool {
		local, dom, ok := strings.Cut(addr, "@")
		switch {
		case !ok || !live[dom]:
			note("mail: %s %s isn't on a mail domain: left out", what, addr)
		case reserved(local):
			note("mail: %s %s is a reserved address: left out", what, addr)
		case used[addr] != "":
			note("mail: %s %s is already %s's: left out", what, addr, used[addr])
		default:
			return true
		}
		return false
	}
	// Aliases are keyed by the person's uuid: only the account with that
	// uuid gets them (a re-created username never inherits them).
	byUUID := map[string]string{}
	for _, a := range doc.Accounts {
		byUUID[a.UUID] = a.Username
	}
	uuids := make([]string, 0, len(st.Aliases))
	for id := range st.Aliases {
		uuids = append(uuids, id)
	}
	sort.Strings(uuids)
	for _, id := range uuids {
		u, ok := byUUID[id]
		if !ok {
			if len(st.Aliases[id].Addresses) > 0 {
				note("mail: %s's aliases are left out: that account has no mailbox", st.Aliases[id].Username)
			}
			continue
		}
		for _, a := range st.Aliases[id].Addresses {
			a = strings.ToLower(a)
			if addrOK(a, "alias") {
				used[a] = u
				doc.Aliases = append(doc.Aliases, mailprovider.Alias{Address: a, Username: u})
			}
		}
	}
	groups := make([]string, 0, len(st.Lists))
	for g := range st.Lists {
		groups = append(groups, g)
	}
	sort.Strings(groups)
	for _, g := range groups {
		l := st.Lists[g]
		local := strings.ToLower(g)
		if !localPartRe.MatchString(local) {
			note("mail: the group %s can't be a list address: left out", g)
			continue
		}
		addr := local + "@" + strings.ToLower(l.Domain)
		if !addrOK(addr, "list") {
			continue
		}
		used[addr] = "the list " + g
		var ms []string
		for _, u := range m.Groups[g].Members {
			if u = strings.ToLower(u); accounts[u] && inGroup(u, g) {
				ms = append(ms, u)
			}
		}
		sort.Strings(ms)
		if ms == nil {
			ms = []string{}
		}
		posting := l.Posting
		if posting == "" {
			posting = state.MailPostingMembers
		}
		doc.Lists = append(doc.Lists, mailprovider.List{Address: addr, Members: ms, Posting: posting})
	}
	for _, u := range m.Groups[lldap.AdminGroup].Members {
		if u = strings.ToLower(u); accounts[u] {
			doc.Postmaster = append(doc.Postmaster, u)
		}
	}
	sort.Strings(doc.Postmaster)
	return doc, notes
}

// mailQuota is u's quota: the largest of the rows of groups u is in
// (their order means nothing), else the default size (10 GiB unless
// quota_default_bytes is set).
func mailQuota(st state.MailSettings, m *directory.Membership, u string) int64 {
	var q int64
	for _, r := range st.Quotas {
		if _, ok := m.Users[u][r.Group]; ok && !m.Expired[u][r.Group] && r.Bytes > q {
			q = r.Bytes
		}
	}
	if q == 0 {
		q = mailQuotaDefault(st)
	}
	return q
}

// mailQuotaDefault is the size of a person in no quota row.
func mailQuotaDefault(st state.MailSettings) int64 {
	if st.QuotaDefaultBytes > 0 {
		return st.QuotaDefaultBytes
	}
	return state.DefaultMailQuotaBytes
}

// mailDiff classifies the change from one document to the next.
type mailDiff struct {
	// removal: an account, an address, an alias, a list or a list member
	// (or a postmaster) is gone: sent at once.
	removal bool
	// addition: something new to deliver to (debounced 60 s).
	addition bool
	// other: anything else differs (settings, domain states, names).
	other bool
	// removedUsers: accounts gone (their usernames); removedAccounts the
	// count.
	removedUsers    []string
	removedAccounts int
	// removedUUIDs: each removed account's username → its uuid (the
	// mail passwords created under it end, revoke_leave).
	removedUUIDs map[string]string
}

func (d mailDiff) any() bool { return d.removal || d.addition || d.other }

func diffMail(prev, next *mailprovider.MailState) mailDiff {
	var d mailDiff
	if prev == nil {
		d.other = true
		return d
	}
	pa, na := map[string]mailprovider.Account{}, map[string]mailprovider.Account{}
	for _, a := range prev.Accounts {
		pa[a.UUID] = a
	}
	for _, a := range next.Accounts {
		na[a.UUID] = a
	}
	for id, a := range pa {
		b, ok := na[id]
		if !ok || b.Username != a.Username {
			d.removal = true
			d.removedAccounts++
			d.removedUsers = append(d.removedUsers, a.Username)
			if d.removedUUIDs == nil {
				d.removedUUIDs = map[string]string{}
			}
			d.removedUUIDs[a.Username] = id
			continue
		}
		if !subset(a.Addresses, b.Addresses) {
			d.removal = true
		}
		if !subset(b.Addresses, a.Addresses) {
			d.addition = true
		}
	}
	for id := range na {
		if _, ok := pa[id]; !ok {
			d.addition = true
		}
	}
	sort.Strings(d.removedUsers)
	alias := func(s []mailprovider.Alias) []string {
		var out []string
		for _, a := range s {
			out = append(out, a.Address+"\x00"+a.Username)
		}
		return out
	}
	if !subset(alias(prev.Aliases), alias(next.Aliases)) {
		d.removal = true
	}
	if !subset(alias(next.Aliases), alias(prev.Aliases)) {
		d.addition = true
	}
	pl, nl := map[string]mailprovider.List{}, map[string]mailprovider.List{}
	for _, l := range prev.Lists {
		pl[l.Address] = l
	}
	for _, l := range next.Lists {
		nl[l.Address] = l
	}
	for a, l := range pl {
		n, ok := nl[a]
		if !ok || !subset(l.Members, n.Members) {
			d.removal = true
		}
		if ok && (!subset(n.Members, l.Members) || n.Posting != l.Posting) {
			if n.Posting != l.Posting {
				d.other = true
			} else {
				d.addition = true
			}
		}
	}
	for a := range nl {
		if _, ok := pl[a]; !ok {
			d.addition = true
		}
	}
	if !subset(prev.Postmaster, next.Postmaster) {
		d.removal = true
	}
	if !subset(next.Postmaster, prev.Postmaster) {
		d.addition = true
	}
	// Everything else: compare the documents without the parts above.
	strip := func(s *mailprovider.MailState) mailprovider.MailState {
		c := *s
		c.Generation, c.ConfirmMassRemoval = 0, false
		c.Aliases, c.Lists, c.Postmaster = nil, nil, nil
		c.Accounts = nil
		for _, a := range s.Accounts {
			a.Addresses = nil
			c.Accounts = append(c.Accounts, a)
		}
		sort.Slice(c.Accounts, func(i, j int) bool { return c.Accounts[i].UUID < c.Accounts[j].UUID })
		return c
	}
	sp, sn := strip(prev), strip(next)
	// Accounts added or removed already count; compare the kept ones.
	keep := func(s []mailprovider.Account, other map[string]mailprovider.Account) []mailprovider.Account {
		var out []mailprovider.Account
		for _, a := range s {
			if _, ok := other[a.UUID]; ok {
				out = append(out, a)
			}
		}
		return out
	}
	sp.Accounts, sn.Accounts = keep(sp.Accounts, na), keep(sn.Accounts, pa)
	if !reflect.DeepEqual(sp, sn) {
		d.other = true
	}
	return d
}

// subset: every element of a is in b.
func subset(a, b []string) bool {
	in := map[string]bool{}
	for _, x := range b {
		in[x] = true
	}
	for _, x := range a {
		if !in[x] {
			return false
		}
	}
	return true
}

// mailDMARCFloor is domain n's dmarc_floor (contract §19.5): the
// stricter of the policy its last validated set published and its
// dmarc_start.
func mailDMARCFloor(st state.MailSettings, n, start string) string {
	return mailprovider.StricterDMARC(start, st.DMARCPublished[strings.ToLower(n)])
}

// mailDuration is a Settings → Mail duration, or def when unset.
func mailDuration(v, def string) string {
	if v == "" {
		return def
	}
	return v
}
