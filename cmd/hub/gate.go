package main

// hub descheduler-gate --selector=<label selector> -- <descheduler argv…>
//
// Core Task 36 ruling R36-21: the HA rebalancer's run, in the descheduler
// image's container (this binary seeded into /portcullis-bin by the
// pod's init container, `hub seed-self`): every node the selector names
// (the primary site's) Ready → exec the descheduler, whose exit status is
// the run's (a real error stays non-zero); any of them not Ready → one
// "skipped" line and exit 0 (R36-15: a run never fights a recovery, and a
// skipped run isn't a failed one); the nodes unreadable, or none listed →
// exit 1 (fail closed). Reads nodes only (the descheduler ServiceAccount's
// own read).

import (
	"context"
	"fmt"
	"io"
	"os"
	"sort"
	"strings"
	"syscall"
	"time"

	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/rest"
)

type gateDeps struct {
	list func(ctx context.Context, selector string) ([]corev1.Node, error)
	exec func(argv []string) error
}

func realGateDeps() gateDeps {
	return gateDeps{
		list: func(ctx context.Context, sel string) ([]corev1.Node, error) {
			cfg, err := rest.InClusterConfig()
			if err != nil {
				return nil, err
			}
			cs, err := kubernetes.NewForConfig(cfg)
			if err != nil {
				return nil, err
			}
			l, err := cs.CoreV1().Nodes().List(ctx, metav1.ListOptions{LabelSelector: sel})
			if err != nil {
				return nil, err
			}
			return l.Items, nil
		},
		exec: func(argv []string) error { return syscall.Exec(argv[0], argv, os.Environ()) },
	}
}

func deschedulerGate(ctx context.Context, args []string, stdout, stderr io.Writer, d gateDeps) int {
	if len(args) < 3 || !strings.HasPrefix(args[0], "--selector=") || args[1] != "--" || strings.TrimPrefix(args[0], "--selector=") == "" ||
		!strings.HasPrefix(args[2], "/") {
		fmt.Fprintln(stderr, "usage: hub descheduler-gate --selector=<label selector> -- </absolute/command> [args…]")
		return 2
	}
	sel, argv := strings.TrimPrefix(args[0], "--selector="), args[2:]
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	nodes, err := d.list(ctx, sel)
	if err != nil {
		fmt.Fprintf(stderr, "descheduler gate: the nodes (%s) unreadable: %v\n", sel, err)
		return 1
	}
	if len(nodes) == 0 {
		fmt.Fprintf(stderr, "descheduler gate: no node matches %s\n", sel)
		return 1
	}
	var notReady []string
	for _, n := range nodes {
		ready := false
		for _, c := range n.Status.Conditions {
			if c.Type == corev1.NodeReady {
				ready = c.Status == corev1.ConditionTrue
			}
		}
		if !ready {
			notReady = append(notReady, n.Name)
		}
	}
	if len(notReady) > 0 {
		sort.Strings(notReady)
		fmt.Fprintf(stdout, "descheduler gate: skipped: %s not Ready (a recovery under way is never rebalanced)\n", strings.Join(notReady, ", "))
		return 0
	}
	if err := d.exec(argv); err != nil {
		fmt.Fprintf(stderr, "descheduler gate: exec %s: %v\n", argv[0], err)
		return 1
	}
	return 0
}
