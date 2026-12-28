package doctor

import (
	"fmt"
	"sort"
	"strings"
)

// Keycloak's own accounts (contract §14.5 "Sign-in"): a sign-in account
// made in Keycloak itself, not in the directory, signs in without being
// managed in the Hub (no People page, no groups, no offboarding).

// KeycloakAccount is one Keycloak-local account of the portcullis realm:
// its username and Keycloak id.
type KeycloakAccount struct {
	User string
	ID   string
}

// SignInAccountsIn is signin_keycloak_local_account's input (nil: it
// couldn't be gathered, nothing fires). Local: the realm's accounts not
// linked to its LDAP federation, the clients' service accounts left out
// (keycloak.Client.LocalUsers). Directory: the directory's people
// (directory.Membership.Users, lowercase); nil = unknown, nothing fires.
type SignInAccountsIn struct {
	Local     []KeycloakAccount
	Directory map[string]bool
}

// KindSignInKeycloakLocal: a Keycloak-local account the directory doesn't
// have.
const KindSignInKeycloakLocal = "signin_keycloak_local_account"

func init() { Register(signInKeycloakLocalCheck{}) }

type signInKeycloakLocalCheck struct{}

func (signInKeycloakLocalCheck) Kind() string { return KindSignInKeycloakLocal }

// Run: one Warning per account, Fingerprint(kind, <user>); the inputs
// digest holds its Keycloak id, so a mute ends when the name is made
// again. Explain-only: the Hub never deletes an account it doesn't manage
// (directory.Service.RemoveStaleKeycloakUser refuses Keycloak-local ones
// alike).
func (signInKeycloakLocalCheck) Run(in *Inputs) []Finding {
	a := in.SignInAccounts
	if a == nil || a.Directory == nil {
		return nil
	}
	local := append([]KeycloakAccount(nil), a.Local...)
	sort.Slice(local, func(i, j int) bool { return local[i].User < local[j].User })
	console := "Keycloak's admin console for the portcullis realm"
	if in.Domain != "" {
		console = fmt.Sprintf("Keycloak's admin console (https://auth.%s/admin/portcullis/console/)", in.Domain)
	}
	var out []Finding
	for _, acc := range local {
		u := strings.ToLower(strings.TrimSpace(acc.User))
		if u == "" || a.Directory[u] {
			continue
		}
		out = append(out, Finding{
			FP: Fingerprint(KindSignInKeycloakLocal, u), Kind: KindSignInKeycloakLocal, Severity: Warning,
			Title: "Keycloak has a sign-in account that isn't in the directory: " + u,
			Why: fmt.Sprintf("%s was made in Keycloak itself, not in Users & Groups, so the Hub doesn't manage it: it isn't on the People page, "+
				"in any group or in the sign-in counts, and removing people never reaches it. It can sign in to Keycloak and to every app that lets any signed-in account in.", u),
			Class: FixExplain,
			Steps: []string{
				fmt.Sprintf("If nobody needs %s, delete it in %s: Users → %s → Delete.", u, console, u),
				fmt.Sprintf("If it is a person, delete the Keycloak account %s first, then add them in People: while it exists, a directory account under that name can't sign in.", u),
				"If it must stay (a Keycloak-only test account), mute this finding with the reason.",
			},
			Inputs: Digest([]string{u, acc.ID}),
		})
	}
	return out
}
