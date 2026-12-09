package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/portcullis/hub/internal/servers"
)

// `hub ha checklist` (contract §20.1 "The CLI twins"): the HA page's
// answer (GET /host/ha) from the running Hub over the host control
// socket, run by `./portcullis ha status|enable` with `kubectl exec`.
// Read-only; turning HA on is the CLI's own operation.

const haUsage = `usage: hub ha checklist
       hub ha maintenance <node> on|off [--confirm]
       hub ha db-hold on|off`

// haMaintenanceTimeout bounds a maintenance call (nodeadm drains first).
var haMaintenanceTimeout = 17 * time.Minute

// haAnswerMax bounds the answer (a longer one is cut: never printed in
// part, a parser would read half a JSON). A variable: tests.
var haAnswerMax = 4 << 20

// haTimeout bounds the call (2 min, as the other twins).
var haTimeout = 2 * time.Minute

func haMain(args []string, stdout, stderr io.Writer, sock string) int {
	if len(args) >= 1 && args[0] == "maintenance" {
		return haMaintenanceMain(args[1:], stdout, stderr, sock)
	}
	if len(args) >= 1 && args[0] == "db-hold" {
		return haDBHoldMain(args[1:], stdout, stderr, sock)
	}
	if len(args) != 1 || args[0] != "checklist" {
		fmt.Fprintln(stderr, haUsage)
		return 2
	}
	if fi, err := os.Stat(sock); err != nil || fi.Mode()&os.ModeSocket == 0 {
		fmt.Fprintln(stderr, "the Hub isn't running")
		return 1
	}
	c := &http.Client{Timeout: haTimeout, Transport: &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		var d net.Dialer
		return d.DialContext(ctx, "unix", sock)
	}}}
	res, err := c.Get("http://hub/host/ha")
	if err != nil {
		var ue *url.Error
		var oe *net.OpError
		switch {
		case errors.As(err, &oe) && oe.Op == "dial":
			fmt.Fprintln(stderr, "the Hub isn't running")
		case errors.As(err, &ue) && ue.Timeout():
			fmt.Fprintln(stderr, "the Hub is still working: run `hub ha checklist` again")
		default:
			fmt.Fprintf(stderr, "the Hub's answer was cut: %v\n", err)
		}
		return 1
	}
	defer res.Body.Close()
	out, err := io.ReadAll(io.LimitReader(res.Body, int64(haAnswerMax)+1))
	switch {
	case err != nil:
		fmt.Fprintf(stderr, "the Hub's answer was cut: %v\n", err)
		return 1
	case len(out) > haAnswerMax:
		fmt.Fprintf(stderr, "the Hub's answer was cut: over %d bytes\n", haAnswerMax)
		return 1
	}
	if res.StatusCode >= 300 {
		fmt.Fprintln(stderr, strings.TrimSpace(string(out)))
		return 1
	}
	stdout.Write(out)
	return 0
}

// haMaintenanceMain is `hub ha maintenance <node> on|off [--confirm]`:
// POST /host/ha/maintenance; nodeadm's answer (JSON) on stdout. 0 done,
// 1 refused (the text on stderr), 2 usage, 3 not answered.
func haMaintenanceMain(args []string, stdout, stderr io.Writer, sock string) int {
	confirm := false
	if len(args) == 3 && args[2] == "--confirm" {
		confirm, args = true, args[:2]
	}
	if len(args) != 2 || (args[1] != "on" && args[1] != "off") || servers.ValidID(args[0]) != nil || (confirm && args[1] != "on") {
		fmt.Fprintln(stderr, haUsage)
		return 2
	}
	if fi, err := os.Stat(sock); err != nil || fi.Mode()&os.ModeSocket == 0 {
		fmt.Fprintln(stderr, "the Hub isn't running")
		return 3
	}
	body, _ := json.Marshal(map[string]any{"node": args[0], "on": args[1] == "on", "confirm": confirm})
	c := &http.Client{Timeout: haMaintenanceTimeout, Transport: &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		var d net.Dialer
		return d.DialContext(ctx, "unix", sock)
	}}}
	res, err := c.Post("http://hub/host/ha/maintenance", "application/json", bytes.NewReader(body))
	if err != nil {
		var oe *net.OpError
		if errors.As(err, &oe) && oe.Op == "dial" {
			fmt.Fprintln(stderr, "the Hub isn't running")
		} else {
			fmt.Fprintf(stderr, "the Hub's answer was cut: %v\n", err)
		}
		return 3
	}
	defer res.Body.Close()
	out, _ := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if res.StatusCode >= 300 {
		fmt.Fprintln(stderr, strings.TrimSpace(string(out)))
		if res.StatusCode >= 500 {
			return 3
		}
		return 1
	}
	stdout.Write(out)
	return 0
}

// haDBHoldMain is `hub ha db-hold on|off`: POST /host/ha/db-hold (core's
// database upgrade on an HA cluster); nodeadm's answer (JSON) on stdout.
// 0 done, 1 refused (the text on stderr), 2 usage, 3 not answered.
func haDBHoldMain(args []string, stdout, stderr io.Writer, sock string) int {
	if len(args) != 1 || (args[0] != "on" && args[0] != "off") {
		fmt.Fprintln(stderr, haUsage)
		return 2
	}
	if fi, err := os.Stat(sock); err != nil || fi.Mode()&os.ModeSocket == 0 {
		fmt.Fprintln(stderr, "the Hub isn't running")
		return 3
	}
	body, _ := json.Marshal(map[string]any{"on": args[0] == "on"})
	c := &http.Client{Timeout: haTimeout + 30*time.Second, Transport: &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		var d net.Dialer
		return d.DialContext(ctx, "unix", sock)
	}}}
	res, err := c.Post("http://hub/host/ha/db-hold", "application/json", bytes.NewReader(body))
	if err != nil {
		var oe *net.OpError
		if errors.As(err, &oe) && oe.Op == "dial" {
			fmt.Fprintln(stderr, "the Hub isn't running")
		} else {
			fmt.Fprintf(stderr, "the Hub's answer was cut: %v\n", err)
		}
		return 3
	}
	defer res.Body.Close()
	out, _ := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if res.StatusCode >= 300 {
		fmt.Fprintln(stderr, strings.TrimSpace(string(out)))
		if res.StatusCode >= 500 {
			return 3
		}
		return 1
	}
	stdout.Write(out)
	return 0
}
