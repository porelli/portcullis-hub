package main

import (
	"context"
	"fmt"
	"io"
	"net"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/portcullis/hub/internal/volcopy"
)

// Helper subcommands (contract §6 "On Kubernetes", §3.4, §13.7), run in
// helper pods and init containers from the Hub's own image; dispatched
// before any environment is read, like `hub folderfix`:
//
//	hub helper idle                 sleep until SIGTERM (the helper pod's main process)
//	hub helper listen <addr>        accept TCP connections, answer "ok" (netpol probe)
//	hub helper dial <ip:port>       connect within 3 s; exit 0 = reached
//	hub volcopy out <dir>           <dir> as a tar on stdout ("data/…" entries)
//	hub volcopy in <dir>            extract a tar from stdin into <dir>
//	hub volcopy read <dir> <max> <path>…  files of <dir> as JSON (the database upgrade's probe)
//	hub seed <src> <dst>            copy src/. into dst when dst is empty (K4)
//	hub seed-self <dir>             copy only this binary to <dir>/hub (0555, atomic)
//	hub rev <dir>                   print <dir>/.rev (exit 1 when missing)
//	hub rev <dir> <doc>             print <dir>/.rev-<doc> (a published document, contract §4)
//	hub descheduler-gate --selector=<s> -- <argv…>  the HA rebalancer's run (gate.go, R36-21)
func helperMain(args []string, stdin io.Reader, stdout, stderr io.Writer) int {
	if len(args) == 0 {
		fmt.Fprintln(stderr, "usage: hub helper|volcopy|seed|rev …")
		return 2
	}
	var err error
	switch {
	case args[0] == "helper" && len(args) == 2 && args[1] == "idle":
		err = idle()
	case args[0] == "helper" && len(args) == 3 && args[1] == "listen":
		err = listen(args[2])
	case args[0] == "helper" && len(args) == 3 && args[1] == "dial":
		err = dial(args[2])
	case args[0] == "volcopy" && len(args) == 3 && args[1] == "out":
		err = volcopy.Out(args[2], stdout)
	case args[0] == "volcopy" && len(args) == 3 && args[1] == "in":
		err = volcopy.In(args[2], stdin)
	case args[0] == "volcopy" && len(args) >= 5 && args[1] == "read":
		var max int64
		if max, err = strconv.ParseInt(args[3], 10, 64); err != nil || max <= 0 || max > 1<<20 {
			fmt.Fprintln(stderr, "hub volcopy read: max must be 1–1048576 bytes")
			return 2
		}
		err = volcopy.Read(args[2], max, args[4:], stdout)
	case args[0] == "descheduler-gate":
		return deschedulerGate(context.Background(), args[1:], stdout, stderr, realGateDeps())
	case args[0] == "seed-self" && len(args) == 2:
		err = volcopy.SeedSelf(args[1])
	case args[0] == "seed" && len(args) == 3:
		err = volcopy.Seed(args[1], args[2])
	case args[0] == "rev" && len(args) == 2:
		var rev string
		if rev, err = volcopy.Rev(args[1]); err == nil {
			fmt.Fprintln(stdout, rev)
		}
	case args[0] == "rev" && len(args) == 3:
		var rev string
		if rev, err = volcopy.RevOf(args[1], args[2]); err == nil {
			fmt.Fprintln(stdout, rev)
		}
	default:
		fmt.Fprintf(stderr, "hub %s: bad arguments\n", strings.Join(args, " "))
		return 2
	}
	if err != nil {
		fmt.Fprintf(stderr, "hub %s: %v\n", args[0], err)
		return 1
	}
	return 0
}

// isHelperCommand: args[1] names a helper subcommand.
func isHelperCommand(args []string) bool {
	if len(args) < 2 {
		return false
	}
	switch args[1] {
	case "helper", "volcopy", "seed", "seed-self", "rev", "descheduler-gate":
		return true
	}
	return false
}

func idle() error {
	c := make(chan os.Signal, 1)
	signal.Notify(c, syscall.SIGTERM, syscall.SIGINT)
	<-c
	return nil
}

func listen(addr string) error {
	l, err := net.Listen("tcp", addr)
	if err != nil {
		return err
	}
	for {
		c, err := l.Accept()
		if err != nil {
			return err
		}
		c.SetDeadline(time.Now().Add(3 * time.Second))
		io.WriteString(c, "ok\n")
		c.Close()
	}
}

func dial(addr string) error {
	if _, _, err := net.SplitHostPort(addr); err != nil {
		return err
	}
	c, err := net.DialTimeout("tcp", addr, 3*time.Second)
	if err != nil {
		return err
	}
	c.SetDeadline(time.Now().Add(3 * time.Second))
	b := make([]byte, 3)
	_, err = io.ReadFull(c, b)
	c.Close()
	if err != nil || string(b) != "ok\n" {
		return fmt.Errorf("no answer from %s", addr)
	}
	return nil
}
