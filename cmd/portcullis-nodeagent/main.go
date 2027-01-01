// Command portcullis-nodeagent is the cluster node's host service
// (contract §20.3, §20.4, §20.11), installed as
// /usr/local/lib/portcullis/nodeagent by join.sh:
//
//	nodeagent join             join the cluster; the join code on stdin (never an argument)
//	nodeagent adopt-csr <id>   the first node (init's): a new key, its CSR on stdout
//	nodeagent adopt            the first node: its CLI-signed certificate on stdin (JSON)
//	nodeagent serve            the API on <mesh ip>:7443, the echo on :7444, the probes
//	nodeagent mesh-up          bring pcmesh up with the stored plan (the unit's ExecStartPre)
//	nodeagent serve --probes-only --root <dir>
//	                           CI only (core's e2e-ha-k3d, a test DaemonSet on k3d
//	                           nodes): the public ingress probes and only the
//	                           health and probe routes (every other route 404),
//	                           from the state under <dir> (state.json, ca.crt,
//	                           node.pem, targets.json at their host paths); no
//	                           pcmesh, RTT, renewal or host change
//	nodeagent checks [--json] [--dry-run]   the host checks
//	nodeagent hostcare enable [--binary-file <path>] [--config-stdin]
//	                           turn host care on (from off; the install host's
//	                           CLI hands its config in on stdin)
//	nodeagent hostcare disable turn host care off (the disable procedure)
//	nodeagent hostcare state   on, off or incomplete
//	nodeagent version
package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"golang.zx2c4.com/wireguard/wgctrl"

	"github.com/portcullis/hub/internal/hostcare"
	na "github.com/portcullis/hub/internal/nodeagent"
	"github.com/portcullis/hub/internal/nodeagent/host"
	"github.com/portcullis/hub/internal/version"
)

func main() {
	os.Exit(Main(os.Args[1:], os.Stdin, os.Stdout, os.Stderr))
}

const usage = "usage: nodeagent join|adopt-csr <id>|adopt|serve [--probes-only --root <dir>]|mesh-up|checks [--json] [--dry-run]|" +
	"hostcare enable [--binary-file <path>] [--config-stdin]|hostcare disable|hostcare state|version"

// Main is the command. Exit codes: 0 done, 1 failed, 2 usage (hostcare:
// 6 busy).
func Main(args []string, stdin io.Reader, stdout, stderr io.Writer) int {
	if len(args) == 0 {
		fmt.Fprintln(stderr, usage)
		return 2
	}
	log := slog.New(slog.NewTextHandler(stderr, &slog.HandlerOptions{Level: slog.LevelInfo}))
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	switch args[0] {
	case "version", "--version":
		fmt.Fprintln(stdout, version.Version)
		return 0
	case "checks":
		return checks(ctx, args[1:], stdout, stderr)
	case "hostcare":
		return hostCare(ctx, args[1:], stdin, stdout, stderr, log)
	case "join":
		if len(args) != 1 {
			fmt.Fprintln(stderr, "nodeagent join takes no arguments: the join code comes on stdin (it is a secret)")
			return 2
		}
		return join(ctx, stdin, stdout, stderr, log)
	case "adopt-csr", "adopt":
		if (args[0] == "adopt-csr") != (len(args) == 2) || len(args) > 2 {
			fmt.Fprintln(stderr, usage)
			return 2
		}
		if os.Geteuid() != 0 {
			fmt.Fprintln(stderr, "nodeagent "+args[0]+": run it as root")
			return 1
		}
		a := host.New(host.Config{Version: version.Version, Log: log})
		if args[0] == "adopt-csr" {
			csr, err := a.AdoptCSR(ctx, args[1])
			if err != nil {
				fmt.Fprintln(stderr, "nodeagent adopt-csr:", err)
				return 1
			}
			stdout.Write(csr)
			return 0
		}
		if err := a.Adopt(ctx, stdin); err != nil {
			fmt.Fprintln(stderr, "nodeagent adopt:", err)
			return 1
		}
		fmt.Fprintln(stdout, "nodeagent adopted: "+host.UnitName+" runs")
		return 0
	case "serve":
		if len(args) > 1 {
			return probesOnly(ctx, args[1:], stderr, log)
		}
		fallthrough
	case "mesh-up":
		if len(args) != 1 {
			fmt.Fprintln(stderr, usage)
			return 2
		}
		a, closeWG, err := loaded(log)
		if err != nil {
			fmt.Fprintln(stderr, "nodeagent:", err)
			return 1
		}
		defer closeWG()
		if err := a.MeshUp(ctx); err != nil {
			fmt.Fprintln(stderr, "nodeagent:", err)
			return 1
		}
		if args[0] == "mesh-up" {
			return 0
		}
		if err := serve(ctx, a, log); err != nil {
			fmt.Fprintln(stderr, "nodeagent:", err)
			return 1
		}
		return 0
	default:
		fmt.Fprintln(stderr, usage)
		return 2
	}
}

func newAgent(log *slog.Logger) (*host.Agent, func(), error) {
	wg, err := wgctrl.New()
	if err != nil {
		return nil, func() {}, fmt.Errorf("WireGuard control: %v", err)
	}
	a := host.New(host.Config{Version: version.Version, WG: wg, Log: log})
	return a, func() { wg.Close() }, nil
}

func loaded(log *slog.Logger) (*host.Agent, func(), error) {
	if os.Geteuid() != 0 {
		return nil, func() {}, errors.New("run it as root")
	}
	a, closeWG, err := newAgent(log)
	if err != nil {
		return nil, closeWG, err
	}
	if err := a.Load(); err != nil {
		closeWG()
		return nil, func() {}, err
	}
	return a, closeWG, nil
}

func checks(ctx context.Context, args []string, stdout, stderr io.Writer) int {
	asJSON, dry := false, false
	for _, f := range args {
		switch f {
		case "--json":
			asJSON = true
		case "--dry-run":
			dry = true
		default:
			fmt.Fprintln(stderr, usage)
			return 2
		}
	}
	a := host.New(host.Config{Version: version.Version})
	c := a.HostChecks(ctx)
	if asJSON {
		json.NewEncoder(stdout).Encode(c)
	} else {
		for _, x := range c.Checks {
			mark := "ok  "
			if !x.OK {
				mark = "FAIL"
			}
			fmt.Fprintf(stdout, "%s %-20s %s\n", mark, x.ID, x.Detail)
		}
		fmt.Fprintf(stdout, "memory %d bytes, %d CPUs, model %q: class %s suggested\n", c.MemBytes, c.CPUs, c.Model, c.ClassSuggestion)
	}
	if dry {
		return 0
	}
	for _, x := range c.Checks {
		if !x.OK && (x.ID == "wireguard" || x.ID == "ports" || x.ID == "mesh_subnet") {
			return 1
		}
	}
	return 0
}

// hostCare is `nodeagent hostcare enable [--binary-file <path>]
// [--config-stdin] | disable | state` (host-care plan 05, contract §20.3),
// root only: 0 done, 1 failed, 2 usage, 6 busy. state prints on, off or
// incomplete (a missing or unreadable state.json: the error, exit 1).
func hostCare(ctx context.Context, args []string, stdin io.Reader, stdout, stderr io.Writer, log *slog.Logger) int {
	if len(args) == 0 {
		fmt.Fprintln(stderr, usage)
		return 2
	}
	var o host.EnableOptions
	configStdin := false
	switch args[0] {
	case "state", "disable":
		if len(args) != 1 {
			fmt.Fprintln(stderr, usage)
			return 2
		}
	case "enable":
		rest := args[1:]
		for len(rest) > 0 {
			f := rest[0]
			switch {
			case f == "--config-stdin" && !configStdin:
				configStdin = true
				rest = rest[1:]
			case f == "--binary-file" && o.BinaryFile == "" && len(rest) > 1 && rest[1] != "":
				o.BinaryFile, rest = rest[1], rest[2:]
			case strings.HasPrefix(f, "--binary-file=") && o.BinaryFile == "" && len(f) > len("--binary-file="):
				o.BinaryFile, rest = strings.TrimPrefix(f, "--binary-file="), rest[1:]
			default:
				fmt.Fprintln(stderr, usage)
				return 2
			}
		}
	default:
		fmt.Fprintln(stderr, usage)
		return 2
	}
	if os.Geteuid() != 0 {
		fmt.Fprintln(stderr, "nodeagent hostcare "+args[0]+": run it as root")
		return 1
	}
	if configStdin {
		b, err := io.ReadAll(io.LimitReader(stdin, hostcare.MaxConfig+1))
		if err != nil {
			fmt.Fprintln(stderr, "nodeagent hostcare enable: --config-stdin:", err)
			return 1
		}
		o.Config = b
	}
	a := host.New(host.Config{Version: version.Version, Log: log})
	// Without its identity (no state.json) the nodeagent still reads the
	// state and runs a local disable; the calls to nodeadm then fail.
	_ = a.Load()
	if args[0] == "state" {
		s, err := a.HostCareState()
		if err != nil {
			fmt.Fprintln(stderr, "nodeagent hostcare state:", err)
			return 1
		}
		fmt.Fprintln(stdout, s)
		return 0
	}
	// The result is printed at the end (stdout on 0, else stderr); the
	// "waiting …" lines reach stderr as they happen (a disable may wait up
	// to an hour for a running host-care run).
	var out bytes.Buffer
	var code int
	if args[0] == "enable" {
		o.Progress = stderr
		code = a.HostCareEnable(ctx, o, &out)
	} else {
		code = a.HostCareDisable(ctx, host.DisableOptions{Progress: stderr}, &out)
	}
	w := stdout
	if code != 0 {
		w = stderr
	}
	w.Write(out.Bytes())
	return code
}

func join(ctx context.Context, stdin io.Reader, stdout, stderr io.Writer, log *slog.Logger) int {
	if os.Geteuid() != 0 {
		fmt.Fprintln(stderr, "nodeagent join: run it as root")
		return 1
	}
	a, closeWG, err := newAgent(log)
	if err != nil {
		fmt.Fprintln(stderr, "nodeagent join:", err)
		return 1
	}
	defer closeWG()
	c := &http.Client{Timeout: 5 * time.Minute, Transport: &http.Transport{Proxy: http.ProxyFromEnvironment, TLSHandshakeTimeout: 15 * time.Second,
		ResponseHeaderTimeout: 60 * time.Second}}
	if err := a.Join(ctx, stdin, stdout, host.JoinDeps{HTTP: c}); err != nil {
		fmt.Fprintln(stderr, "nodeagent join:", err)
		return 1
	}
	return 0
}

// probesOnly is `serve --probes-only --root <dir>`: the agent's state read
// under <dir> (Config.Root), then the probe rounds and only the health
// and probe routes of the API (host.ProbesOnlyHandler, mTLS as always;
// every other route 404). It never touches the host: no pcmesh, no RTT
// echo, no certificate renewal, no k3s, no upgrade. Core's e2e-ha-k3d runs it as a test
// DaemonSet on k3d nodes, where there is no mesh to bring up.
func probesOnly(ctx context.Context, args []string, stderr io.Writer, log *slog.Logger) int {
	root := ""
	if len(args) == 3 && args[0] == "--probes-only" && args[1] == "--root" {
		root = args[2]
	}
	if root == "" || root[0] != '/' {
		fmt.Fprintln(stderr, usage)
		return 2
	}
	a := host.New(host.Config{Version: version.Version, Log: log, Root: root})
	if err := a.Load(); err != nil {
		fmt.Fprintln(stderr, "nodeagent:", err)
		return 1
	}
	st := a.State()
	ln, err := net.Listen("tcp4", net.JoinHostPort(st.MeshIP, fmt.Sprint(host.APIPort)))
	if err != nil {
		fmt.Fprintln(stderr, "nodeagent: the API listener:", err)
		return 1
	}
	srv := &http.Server{Handler: a.ProbesOnlyHandler(ctx), TLSConfig: a.TLSConfig(), ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout: 30 * time.Second, WriteTimeout: 60 * time.Second, IdleTimeout: 60 * time.Second,
		ErrorLog: slog.NewLogLogger(log.Handler(), slog.LevelDebug)}
	go a.RunProbes(ctx)
	go func() {
		<-ctx.Done()
		sctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		srv.Shutdown(sctx)
	}()
	log.Info("nodeagent serving the probes only", "id", st.ID, "addr", ln.Addr().String(), "version", version.Version)
	if err := srv.ServeTLS(ln, "", ""); err != nil && !errors.Is(err, http.ErrServerClosed) {
		fmt.Fprintln(stderr, "nodeagent:", err)
		return 1
	}
	return 0
}

// serve runs the API, the echo, the probes and a periodic re-apply of
// the mesh (the rules kept in place) until ctx ends.
func serve(ctx context.Context, a *host.Agent, log *slog.Logger) error {
	st := a.State()
	ln, err := net.Listen("tcp4", net.JoinHostPort(st.MeshIP, fmt.Sprint(host.APIPort)))
	if err != nil {
		return fmt.Errorf("the API listener: %v", err)
	}
	pc, err := net.ListenPacket("udp4", net.JoinHostPort(st.MeshIP, fmt.Sprint(na.EchoPort)))
	if err != nil {
		ln.Close()
		return fmt.Errorf("the echo listener: %v", err)
	}
	srv := &http.Server{Handler: a.Handler(ctx), TLSConfig: a.TLSConfig(), ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout: 30 * time.Second, WriteTimeout: 60 * time.Second, IdleTimeout: 60 * time.Second,
		ErrorLog: slog.NewLogLogger(log.Handler(), slog.LevelDebug)}
	go a.ServeEcho(ctx, pc)
	go a.RunProbes(ctx)
	go a.RunRTT(ctx)
	go a.RunRenewal(ctx)
	go a.RunCutList(ctx)
	// Host care (plan 05): the post-boot check once, then the loop.
	go func() {
		a.PostBoot(ctx)
		a.RunHostCare(ctx)
	}()
	go func() {
		t := time.NewTicker(time.Minute)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				if err := a.MeshUp(ctx); err != nil {
					log.Warn("mesh re-apply", "err", err.Error())
				}
			}
		}
	}()
	go func() {
		<-ctx.Done()
		sctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		srv.Shutdown(sctx)
	}()
	log.Info("nodeagent serving", "id", st.ID, "addr", ln.Addr().String(), "version", version.Version)
	if err := srv.ServeTLS(ln, "", ""); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}
