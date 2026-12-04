package kube

import (
	"bytes"
	"os"
	"strings"
	"testing"

	"github.com/google/cel-go/cel"
	admissionv1 "k8s.io/api/admissionregistration/v1"
	"k8s.io/apimachinery/pkg/util/version"
	utilyaml "k8s.io/apimachinery/pkg/util/yaml"
	"k8s.io/apiserver/pkg/cel/environment"
)

// TestAdmissionCELCompiles compiles every expression of the admission
// policies with the API server's CEL environment at the floor
// (Kubernetes 1.33): a broken expression or a function 1.33 lacks fails
// here, before it reaches a cluster (core applies these files byte for
// byte).
func TestAdmissionCELCompiles(t *testing.T) {
	// The ten policies: policies.yaml and (NEW, HA) nodeadm-tokens.yaml.
	var b []byte
	for _, f := range []string{"testdata/admission/policies.yaml", "testdata/admission/nodeadm-tokens.yaml"} {
		f, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		b = append(append(b, f...), []byte("\n---\n")...)
	}
	base := environment.MustBaseEnvSet(version.MajorMinor(1, 33))
	set, err := base.Extend(environment.VersionedOptions{IntroducedVersion: version.MajorMinor(1, 0), EnvOptions: []cel.EnvOption{
		cel.Variable("object", cel.DynType), cel.Variable("oldObject", cel.DynType), cel.Variable("params", cel.DynType),
		cel.Variable("request", cel.DynType), cel.Variable("namespaceObject", cel.DynType),
		cel.Variable("variables", cel.MapType(cel.StringType, cel.DynType)),
	}})
	if err != nil {
		t.Fatal(err)
	}
	env, err := set.Env(environment.NewExpressions)
	if err != nil {
		t.Fatal(err)
	}
	// The check would catch what broke before: a function newer than the
	// floor, and a quote that isn't CEL.
	for _, bad := range []string{"[[1]].flatten()", "'isn''t'"} {
		if _, iss := env.Compile(bad); iss == nil || iss.Err() == nil {
			t.Errorf("%s compiled at 1.33", bad)
		}
	}
	dec := utilyaml.NewYAMLOrJSONDecoder(bytes.NewReader(b), 4096)
	n, policies := 0, 0
	for {
		var p admissionv1.ValidatingAdmissionPolicy
		if err := dec.Decode(&p); err != nil {
			break
		}
		if p.Name == "" {
			continue
		}
		policies++
		compile := func(where, expr string) {
			if strings.TrimSpace(expr) == "" {
				return
			}
			n++
			if _, iss := env.Compile(expr); iss != nil && iss.Err() != nil {
				t.Errorf("%s %s: %v", p.Name, where, iss.Err())
			}
		}
		for _, v := range p.Spec.Variables {
			compile("variable "+v.Name, v.Expression)
		}
		for i, v := range p.Spec.Validations {
			compile("validation "+string(rune('0'+i)), v.Expression)
			compile("messageExpression", v.MessageExpression)
		}
		for _, m := range p.Spec.MatchConditions {
			compile("matchCondition "+m.Name, m.Expression)
		}
	}
	if policies != 14 || n < 120 { // 14 with portcullis-core-descheduler (core ruling R36-15)
		t.Fatalf("%d policies, %d expressions", policies, n)
	}
}
