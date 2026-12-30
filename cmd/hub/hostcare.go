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
	"os"
	"strings"
	"time"

	"github.com/portcullis/hub/internal/hostcare"
	"github.com/portcullis/hub/internal/hub"
	"github.com/portcullis/hub/internal/servers"
)

// `hub hostcare …` (contract §21.16 "Hub control socket"): the clients of
// `./portcullis host …` on the Kubernetes install host, run with `kubectl
// exec -i`. There is no `on` (U2): host care is turned on on the node.

const hostCareUsage = `usage: hub hostcare cluster off [--actor cli:<user>]
       hub hostcare node <id> off [--actor cli:<user>]
       hub hostcare settings < settings.json
       hub hostcare status [--json]`

// hostCareDefaultActor is the actor when the CLI names none.
const hostCareDefaultActor = "cli:" + hub.HostActor

// hostCareTimeout bounds a call (2 min, as the other twins).
var hostCareTimeout = 2 * time.Minute

// hostCareMain: 0 done, 1 refused (the text on stderr), 2 usage, 3 not
// answered.
func hostCareMain(args []string, stdin io.Reader, stdout, stderr io.Writer, sock string) int {
	usage := func() int {
		fmt.Fprintln(stderr, hostCareUsage)
		return 2
	}
	// The on forms don't exist: the same text as the Hub's.
	if (len(args) >= 2 && args[0] == "cluster" && args[1] == "on") || (len(args) >= 3 && args[0] == "node" && args[2] == "on") {
		fmt.Fprintln(stderr, hub.HostCareOnNodeText)
		return 2
	}
	if len(args) == 0 {
		return usage()
	}
	switch args[0] {
	case "cluster", "node":
		var node string
		rest := args[1:]
		if args[0] == "node" {
			if len(rest) == 0 || servers.ValidID(rest[0]) != nil {
				return usage()
			}
			node, rest = rest[0], rest[1:]
		} else {
			node = "*"
		}
		if len(rest) == 0 || rest[0] != "off" {
			return usage()
		}
		actor := hostCareDefaultActor
		switch {
		case len(rest) == 1:
		case len(rest) == 3 && rest[1] == "--actor" && hostcare.ValidCLIActor(rest[2]):
			actor = rest[2]
		default:
			return usage()
		}
		body, _ := json.Marshal(map[string]string{"node": node, "actor": actor})
		code, _ := hostCareCall(http.MethodPost, "/host/hostcare/off", body, stderr, sock)
		return code
	case "settings":
		if len(args) != 1 {
			return usage()
		}
		doc, err := io.ReadAll(io.LimitReader(stdin, hostcare.MaxSettings+1))
		if err != nil || len(doc) > hostcare.MaxSettings {
			fmt.Fprintln(stderr, "the settings document on stdin can't be read or is over 4 KiB")
			return 2
		}
		code, out := hostCareCall(http.MethodPut, "/host/hostcare/settings", doc, stderr, sock)
		if code == 0 {
			stdout.Write(out)
		}
		return code
	case "status":
		asJSON := len(args) == 2 && args[1] == "--json"
		if len(args) != 1 && !asJSON {
			return usage()
		}
		code, out := hostCareCall(http.MethodGet, "/host/hostcare", nil, stderr, sock)
		if code != 0 {
			return code
		}
		if asJSON {
			stdout.Write(out)
			return 0
		}
		return hostCareStatusText(out, stdout, stderr)
	}
	return usage()
}

// hostCareCall sends one control request; the answer on 2xx.
func hostCareCall(method, path string, body []byte, stderr io.Writer, sock string) (int, []byte) {
	if fi, err := os.Stat(sock); err != nil || fi.Mode()&os.ModeSocket == 0 {
		fmt.Fprintln(stderr, "the Hub isn't running")
		return 3, nil
	}
	c := &http.Client{Timeout: hostCareTimeout, Transport: &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		var d net.Dialer
		return d.DialContext(ctx, "unix", sock)
	}}}
	var rd io.Reader
	if body != nil {
		rd = bytes.NewReader(body)
	}
	req, err := http.NewRequest(method, "http://hub"+path, rd)
	if err != nil {
		fmt.Fprintln(stderr, err)
		return 3, nil
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := c.Do(req)
	if err != nil {
		var oe *net.OpError
		if errors.As(err, &oe) && oe.Op == "dial" {
			fmt.Fprintln(stderr, "the Hub isn't running")
		} else {
			fmt.Fprintf(stderr, "the Hub's answer was cut: %v\n", err)
		}
		return 3, nil
	}
	defer res.Body.Close()
	out, err := io.ReadAll(io.LimitReader(res.Body, 16<<20+1))
	if err != nil || len(out) > 16<<20 {
		fmt.Fprintln(stderr, "the Hub's answer was cut")
		return 3, nil
	}
	if res.StatusCode >= 300 {
		fmt.Fprintln(stderr, strings.TrimSpace(string(out)))
		if res.StatusCode >= 500 {
			return 3, nil
		}
		return 1, nil
	}
	return 0, out
}

// hostCareStatusText prints one line per node from the --json answer.
func hostCareStatusText(out []byte, stdout, stderr io.Writer) int {
	var a struct {
		Nodes []struct {
			Node    string              `json:"node"`
			Enabled bool                `json:"enabled"`
			Status  *hostcare.Status    `json:"status"`
			LastOff *hostcare.OffRecord `json:"last_off"`
		} `json:"nodes"`
	}
	if err := json.Unmarshal(out, &a); err != nil {
		fmt.Fprintln(stderr, "the Hub's answer doesn't decode")
		return 3
	}
	for _, n := range a.Nodes {
		switch {
		case n.Enabled && n.Status != nil:
			fmt.Fprintf(stdout, "%s: on (last report %s)\n", n.Node, n.Status.WrittenAt.UTC().Format(time.RFC3339))
		case n.Enabled:
			fmt.Fprintf(stdout, "%s: on (its report can't be read)\n", n.Node)
		case n.LastOff != nil:
			fmt.Fprintf(stdout, "%s: off (turned off by %s at %s)\n", n.Node, n.LastOff.Actor, n.LastOff.At.UTC().Format(time.RFC3339))
		default:
			fmt.Fprintf(stdout, "%s: off\n", n.Node)
		}
	}
	return 0
}
