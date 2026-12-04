package main

import (
	"context"
	"errors"
	"strings"
	"testing"

	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
)

// Core Task 36 ruling R36-21: the descheduler's gate. Every node the
// selector names Ready → exec the descheduler (its own exit status is the
// run's); any not Ready → a "skipped" line and exit 0 (a recovery under
// way is never fought, and the run isn't a failure); an unreadable or empty
// node list → exit 1 (fail closed: a real error).

func gateNode(name string, ready bool) corev1.Node {
	st := corev1.ConditionFalse
	if ready {
		st = corev1.ConditionTrue
	}
	return corev1.Node{ObjectMeta: metav1.ObjectMeta{Name: name}, Status: corev1.NodeStatus{Conditions: []corev1.NodeCondition{{Type: corev1.NodeReady, Status: st}}}}
}

type gateRig struct {
	nodes    []corev1.Node
	listErr  error
	selector string
	execd    []string
	execErr  error
}

func (r *gateRig) run(t *testing.T, args ...string) (string, int) {
	t.Helper()
	var out, errb strings.Builder
	deps := gateDeps{
		list: func(_ context.Context, sel string) ([]corev1.Node, error) {
			r.selector = sel
			return r.nodes, r.listErr
		},
		exec: func(argv []string) error { r.execd = argv; return r.execErr },
	}
	code := deschedulerGate(context.Background(), args, &out, &errb, deps)
	return out.String() + errb.String(), code
}

var gateArgs = []string{"--selector=portcullis.io/site=main", "--", "/bin/descheduler", "--policy-config-file=/policy/policy.yaml", "--v=2"}

func TestGateAllReadyExecs(t *testing.T) {
	r := &gateRig{nodes: []corev1.Node{gateNode("n1", true), gateNode("n2", true), gateNode("n3", true)}}
	_, code := r.run(t, gateArgs...)
	if code != 0 || r.selector != "portcullis.io/site=main" || strings.Join(r.execd, " ") != "/bin/descheduler --policy-config-file=/policy/policy.yaml --v=2" {
		t.Fatalf("exit %d, selector %q, exec %v", code, r.selector, r.execd)
	}
}

func TestGateNotReadySkipsWithZero(t *testing.T) {
	r := &gateRig{nodes: []corev1.Node{gateNode("n1", true), gateNode("n2", false), gateNode("n3", true)}}
	out, code := r.run(t, gateArgs...)
	if code != 0 || r.execd != nil || !strings.Contains(out, "skipped") || !strings.Contains(out, "n2") {
		t.Fatalf("exit %d, exec %v, out %q (want 0, no exec, a skipped line naming n2)", code, r.execd, out)
	}
}

func TestGateFailsClosed(t *testing.T) {
	r := &gateRig{listErr: errors.New("forbidden")}
	if _, code := r.run(t, gateArgs...); code != 1 || r.execd != nil {
		t.Fatalf("an unreadable list: exit %d, exec %v", code, r.execd)
	}
	r = &gateRig{}
	if _, code := r.run(t, gateArgs...); code != 1 || r.execd != nil {
		t.Fatalf("no node: exit %d, exec %v", code, r.execd)
	}
	r = &gateRig{nodes: []corev1.Node{gateNode("n1", true)}, execErr: errors.New("no such file")}
	if _, code := r.run(t, gateArgs...); code != 1 {
		t.Fatalf("a failed exec: exit %d", code)
	}
}

func TestGateBadArgs(t *testing.T) {
	r := &gateRig{nodes: []corev1.Node{gateNode("n1", true)}}
	for _, a := range [][]string{{}, {"--selector=x"}, {"--selector=x", "--"}, {"--", "/bin/descheduler"}, {"--selector=", "--", "/bin/x"}, {"/bin/x"}} {
		if _, code := r.run(t, a...); code != 2 || r.execd != nil {
			t.Fatalf("args %v: exit %d, exec %v", a, code, r.execd)
		}
	}
	if !isHelperCommand([]string{"hub", "descheduler-gate"}) {
		t.Fatal("descheduler-gate isn't dispatched before the environment is read")
	}
}
