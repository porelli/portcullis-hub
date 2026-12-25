package hub

import (
	"errors"
	"testing"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/signin"
	"github.com/portcullis/hub/internal/state"
)

// TestPickRefusalsCarryField (Plan 7a Task 1, replaces
// TestPickRefusalMatchesHub's Go half): saving an instance's
// sign_in_template as "Bad Id!", "nope" and a disabled "parked" each
// refuses with field: "sign_in_template" (3c's FieldError), while a port
// error has another field.
func TestPickRefusalsCarryField(t *testing.T) {
	f := newInstanceFixture(t, func(st *state.AppState) {
		// Add a disabled "parked" template for testing
		st.SignIn.Templates["parked"] = state.SignInTemplate{
			Name:    "Parked",
			Rule:    signin.Node{Op: "all", Items: []signin.Node{{Leaf: "yubikey_cert"}}},
			Enabled: false,
			BuiltIn: false,
		}
	})
	f.h.SetAudit(&fakeAudit{})

	// Create an instance with the grafana template
	inst, err := f.h.CreateInstanceAs(CreateRequest{
		Template: "grafana",
		ID:       "test-pick",
		Label:    "Test",
	}, root)
	if err != nil {
		t.Fatalf("create instance: %v", err)
	}

	// Test sign_in_template pick errors carry field="sign_in_template"
	for _, tc := range []struct {
		name  string
		value *string
		field string
		code  string
		msg   string
	}{
		{
			name:  "bad id",
			value: strPtr("Bad Id!"),
			field: "sign_in_template",
			code:  CodeInvalid,
			msg:   `sign-in template "Bad Id!": not a template id`,
		},
		{
			name:  "unknown template",
			value: strPtr("nope"),
			field: "sign_in_template",
			code:  CodeUnknown,
			msg:   "no sign-in template nope",
		},
		{
			name:  "disabled template",
			value: strPtr("parked"),
			field: "sign_in_template",
			code:  CodeNotAllowed,
			msg:   `"Parked" is disabled: enable it first`,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := f.h.SaveSettings(inst.ID, SettingsUpdate{
				SignInTemplate: tc.value,
			}, directory.Human("root"))
			if err == nil {
				t.Fatalf("SaveSettings with %s: expected error, got nil", tc.name)
			}

			var fe *FieldError
			if !errors.As(err, &fe) {
				t.Fatalf("%s: error %v (%T) has no field, want field=%q code=%s", tc.name, err, err, tc.field, tc.code)
			}

			if fe.Field != tc.field {
				t.Errorf("%s: field = %q, want %q (code=%q, msg=%q)", tc.name, fe.Field, tc.field, fe.Code, err.Error())
			}
			if fe.Code != tc.code {
				t.Errorf("%s: code = %q, want %q (msg=%q)", tc.name, fe.Code, tc.code, err.Error())
			}
			if err.Error() != tc.msg {
				t.Errorf("%s: message = %q, want %q", tc.name, err.Error(), tc.msg)
			}
		})
	}

	// Test that other settings errors have their own field (not sign_in_template)
	t.Run("other setting field (port)", func(t *testing.T) {
		// Try to save a port that doesn't exist - this should have field "ports.HTTP"
		_, err := f.h.SaveSettings(inst.ID, SettingsUpdate{
			Ports: map[string]string{"HTTP": "70000"},
		}, directory.Human("root"))
		if err == nil {
			t.Fatal("SaveSettings with nonexistent port: expected error, got nil")
		}

		var fe *FieldError
		if !errors.As(err, &fe) {
			t.Fatalf("port error %v (%T) has no field", err, err)
		}

		if fe.Field != "ports.HTTP" {
			t.Errorf("port error field = %q, want %q (code=%q, msg=%q)", fe.Field, "ports.HTTP", fe.Code, err.Error())
		}
		if fe.Code != CodeUnknown {
			t.Errorf("port error code = %q, want %q", fe.Code, CodeUnknown)
		}
		// Field is different from sign_in_template, as required
	})

	// "the template changed while creating: try again" (instances.go,
	// fieldErr(409, "", CodeSyncing, …)) carries no field by construction;
	// reaching it needs a catalog generation change between the create's
	// check and its commit, which this fixture can't stage (ledger ruling).

}

func strPtr(s string) *string {
	return &s
}
