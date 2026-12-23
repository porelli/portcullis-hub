package httpapi

import (
	"reflect"
	"strings"
	"testing"

	"github.com/portcullis/hub/internal/freshauth"
	"github.com/portcullis/hub/internal/hub"
)

// TestOpenAPIMailAIVPNSchemas checks the Mail, AI and VPN operations (Plan 3f Task 1).
func TestOpenAPIMailAIVPNSchemas(t *testing.T) {
	spec := loadOpenAPI(t)
	ty := func(v any) reflect.Type { return reflect.TypeOf(v) }

	// mailProviderGetView is GET /api/instances/{id}/mail-provider's answer.
	type mailProviderGetView struct {
		*hub.MailProviderView
		FreshAuth *freshauth.AuthorizeInfo `json:"fresh_auth"`
	}

	// mailWireAccepted is PUT /api/instances/{id}/mail-provider and POST
	// /api/mail/provider/switch's 202 answer.
	type mailWireAccepted struct {
		OpStarted
		Warning string `json:"warning"`
	}

	// mailProviderBody is PUT /api/instances/{id}/mail-provider's body:
	// wired is required; the wire fields (confirm, the proof, block_hash)
	// and the unwire's drain are disjoint, each read only when sent.
	type mailProviderBody struct {
		Wired        *bool  `json:"wired"`
		Confirm      string `json:"confirm,omitempty"`
		Code         string `json:"code,omitempty"`
		CodeVerifier string `json:"code_verifier,omitempty"`
		Nonce        string `json:"nonce,omitempty"`
		Drain        *bool  `json:"drain,omitempty"` // omitted = true
		BlockHash    string `json:"block_hash,omitempty"`
	}

	// mailSwitchBody is POST /api/mail/provider/switch's body.
	type mailSwitchBody struct {
		To           string `json:"to"`
		Confirm      string `json:"confirm"`
		ConfirmEmpty string `json:"confirm_empty"`
		Code         string `json:"code"`
		CodeVerifier string `json:"code_verifier"`
		Nonce        string `json:"nonce"`
	}

	// mailAdminViewResponse is POST /api/mail/admin-view's answer.
	type mailAdminViewResponse struct {
		URL    string `json:"url"`
		Ticket string `json:"ticket"`
	}

	// aiRevokeBody is POST /api/instances/{id}/ai/revoke's body.
	type aiRevokeBody struct {
		Companion string `json:"companion"`
		User      string `json:"user,omitempty"` // omitted = everyone
	}

	// aiRevokeResponse is POST /api/instances/{id}/ai/revoke's answer.
	type aiRevokeResponse struct {
		Status    string `json:"status"`
		Instance  string `json:"instance"`
		Companion string `json:"companion"`
		User      string `json:"user"`
	}

	// aiDismissBody is POST /api/instances/{id}/ai/dismiss's body.
	type aiDismissBody struct {
		User      string `json:"user"`
		Companion string `json:"companion,omitempty"` // omitted = every companion
	}

	// aiDismissResponse is POST /api/instances/{id}/ai/dismiss's answer.
	type aiDismissResponse struct {
		Status   string `json:"status"`
		Instance string `json:"instance"`
		User     string `json:"user"`
	}

	// aiActivityResponse is GET /api/ai/activity's answer.
	type aiActivityResponse struct {
		Lines            []hub.AccessLine `json:"lines"`
		Incomplete       bool             `json:"incomplete"`
		OlderNotLoaded   bool             `json:"older_not_loaded"`
	}

	// aiProvidersResponse is GET /api/ai/providers's answer.
	type aiProvidersResponse struct {
		Providers []hub.ProviderView `json:"providers"`
	}

	// vpnProviderBody is PUT /api/instances/{id}/vpn-provider's body.
	type vpnProviderBody struct {
		Wired   bool   `json:"wired"`
		Refresh string `json:"refresh,omitempty"`
	}

	// vpnProviderResponse is PUT /api/instances/{id}/vpn-provider's answer.
	type vpnProviderResponse struct {
		Instance string `json:"instance"`
		Wired    bool   `json:"wired"`
	}

	// vpnStaticBody is PUT /api/instances/{id}/vpn-static/{ip}'s body.
	type vpnStaticBody struct {
		User string `json:"user"`
		Name string `json:"name"`
	}

	for _, c := range []struct {
		method, path, status string
		resp, req            reflect.Type // nil: no body
		ignored              bool         // the handler reads no body (an optional empty object)
	}{
		// Mail operations
		{"get", "/api/instances/{id}/mail-provider", "200", ty(mailProviderGetView{}), nil, false},
		{"put", "/api/instances/{id}/mail-provider", "202", ty(mailWireAccepted{}), ty(mailProviderBody{}), false},
		{"post", "/api/mail/provider/switch", "202", ty(mailWireAccepted{}), ty(mailSwitchBody{}), false},
		{"post", "/api/mail/provider/retry-void", "202", ty(OpStarted{}), nil, true},
		{"post", "/api/mail/admin-view", "200", ty(mailAdminViewResponse{}), nil, true},
		{"get", "/api/mail/status", "200", ty(hub.MailStatusView{}), nil, false},
		// AI operations
		{"get", "/api/instances/{id}/ai", "200", ty(hub.InstanceAIView{}), nil, false},
		{"put", "/api/instances/{id}/ai", "200", ty(hub.InstanceAIResult{}), ty(hub.InstanceAIUpdate{}), false},
		{"put", "/api/instances/{id}/ai", "202", ty(OpStarted{}), ty(hub.InstanceAIUpdate{}), false},
		{"post", "/api/instances/{id}/ai/revoke", "200", ty(aiRevokeResponse{}), ty(aiRevokeBody{}), false},
		{"post", "/api/instances/{id}/ai/dismiss", "200", ty(aiDismissResponse{}), ty(aiDismissBody{}), false},
		{"get", "/api/ai/activity", "200", ty(aiActivityResponse{}), nil, false},
		{"get", "/api/ai/providers", "200", ty(aiProvidersResponse{}), nil, false},
		// VPN operations
		{"put", "/api/instances/{id}/vpn-provider", "200", ty(vpnProviderResponse{}), ty(vpnProviderBody{}), false},
		{"put", "/api/instances/{id}/vpn-static/{ip}", "204", nil, ty(vpnStaticBody{}), false},
		{"delete", "/api/instances/{id}/vpn-static/{ip}", "204", nil, nil, false},
		{"post", "/api/instances/{id}/vpn-dns/ack", "204", nil, nil, true},
		{"put", "/api/vpn/settings", "200", ty(hub.VPNSettingsView{}), ty(hub.VPNSettingsUpdate{}), false},
	} {
		k := strings.ToUpper(c.method) + " " + c.path
		op, ok := spec.Paths[c.path][c.method]
		if !ok {
			t.Errorf("spec lacks %s", k)
			continue
		}
		if op.Schema == "todo" {
			t.Errorf("%s is still x-portcullis-schema: todo", k)
		}
		resp, ok := op.Responses[c.status]
		switch {
		case !ok:
			t.Errorf("%s: no %s answer", k, c.status)
		case c.resp == nil:
			if len(resp.Content) != 0 {
				t.Errorf("%s %s: a body, the handler writes none", k, c.status)
			}
		case resp.Content["application/json"].Schema == nil:
			t.Errorf("%s: no %s application/json answer", k, c.status)
		default:
			checkSchema(t, spec, k+" "+c.status, resp.Content["application/json"].Schema, c.resp)
		}
		rs := op.RequestBody.Content["application/json"].Schema
		switch {
		case c.ignored:
			props, _ := rs["properties"].(map[string]any)
			if op.RequestBody.Required || rs == nil || rs["type"] != "object" || rs["additionalProperties"] != false || len(props) != 0 {
				t.Errorf("%s: the handler reads no body: want an optional empty object, got required=%v %v", k, op.RequestBody.Required, rs)
			}
		case c.req == nil:
			if len(op.RequestBody.Content) != 0 {
				t.Errorf("%s: a request body, the handler reads none", k)
			}
		case !op.RequestBody.Required || rs == nil:
			t.Errorf("%s: want a required application/json request body", k)
		default:
			checkSchema(t, spec, k+" request", rs, c.req)
		}
	}
}
