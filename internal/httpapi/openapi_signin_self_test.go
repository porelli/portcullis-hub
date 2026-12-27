package httpapi

import (
	"reflect"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/hub"
)

// TestOpenAPIMySignInAndMail (Plan 9e): every route of one's own Sign-in
// page and its mail passwords has its schema (none is todo), each answer
// and body checked against the Go type the handler writes or reads.
func TestOpenAPIMySignInAndMail(t *testing.T) {
	// The answers the handlers build by hand (from bytes or a map).
	type browserCertAnswer struct {
		P12         string      `json:"p12"`
		Password    string      `json:"password"`
		Filename    string      `json:"filename"`
		Certificate hub.CertRow `json:"certificate"`
	}
	type createdMailPassword struct {
		ID              string `json:"id"`
		Password        string `json:"password"`
		MobileconfigB64 string `json:"mobileconfig_b64"`
	}
	type renewedCert struct {
		Certificate string    `json:"certificate"`
		Serial      string    `json:"serial"`
		NotAfter    time.Time `json:"not_after"`
	}
	checkPersonSchemas(t, []personSchema{
		{"get", "/api/me/mail", "200", reflect.TypeOf(hub.MyMailView{})},
		{"post", "/api/me/mail/passwords", "201", reflect.TypeOf(createdMailPassword{})},
		{"get", "/api/me/signin", "200", reflect.TypeOf(hub.MySignIn{})},
		{"get", "/api/me/signin/history", "200", reflect.TypeOf(hub.HistoryPage{})},
		{"post", "/api/me/signin/browser-certificates", "200", reflect.TypeOf(browserCertAnswer{})},
		{"post", "/api/me/signin/yubikey-certificate/renew", "200", reflect.TypeOf(renewedCert{})},
	})

	type proof struct {
		Code         string `json:"code"`
		CodeVerifier string `json:"code_verifier"`
		Nonce        string `json:"nonce"`
	}
	type mailBody struct {
		Label  string `json:"label"`
		Expiry string `json:"expiry"`
		proof
	}
	type passwordBody struct {
		Password string `json:"password"`
		proof
	}
	type labelBody struct {
		Label string `json:"label"`
	}
	type csrBody struct {
		CSR string `json:"csr"`
	}
	spec := loadOpenAPI(t)
	bodies := []struct {
		method, path string
		typ          reflect.Type
	}{
		{"post", "/api/me/mail/passwords", reflect.TypeOf(mailBody{})},
		{"post", "/api/me/signin/browser-certificates", reflect.TypeOf(browserCertBody{})},
		{"post", "/api/me/signin/yubikey-certificate/renew", reflect.TypeOf(csrBody{})},
		{"put", "/api/me/signin/password", reflect.TypeOf(passwordBody{})},
		{"put", "/api/me/signin/passkeys/{credentialId}/label", reflect.TypeOf(labelBody{})},
		{"put", "/api/me/signin/authenticators/{credentialId}/label", reflect.TypeOf(labelBody{})},
	}
	for _, c := range bodies {
		k := c.method + " " + c.path
		op := spec.Paths[c.path][c.method]
		rs := op.RequestBody.Content["application/json"].Schema
		if rs == nil || !op.RequestBody.Required {
			t.Errorf("%s has no required JSON body", k)
			continue
		}
		checkSchema(t, spec, k+" body", rs, c.typ)
	}
	// The answers without a body.
	for _, c := range [][2]string{
		{"delete", "/api/me/mail/passwords/{id}"},
		{"delete", "/api/me/signin/certificates/{serial}"},
		{"put", "/api/me/signin/password"},
		{"delete", "/api/me/signin/password"},
		{"put", "/api/me/signin/passkeys/{credentialId}/label"},
		{"put", "/api/me/signin/authenticators/{credentialId}/label"},
	} {
		op, ok := spec.Paths[c[1]][c[0]]
		if !ok || op.Schema == "todo" {
			t.Errorf("%s %s missing or still todo", c[0], c[1])
			continue
		}
		if _, ok := op.Responses["204"]; !ok {
			t.Errorf("%s %s has no 204", c[0], c[1])
		}
	}
}
