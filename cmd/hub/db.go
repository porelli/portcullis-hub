package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"
)

// `hub db core-postgres <status|upgrade|reverse|finalize> [--from N --to N]
// [--no-data-check]` (contract §13.19 "Core databases"): core's Postgres
// job by the running Hub over the host control socket (POST
// /host/db/core-postgres), run by `./portcullis db status|upgrade` with
// `rt_exec hub`. The job's lines are printed as they come; the exit code
// is the job's (the helper's: 0 done, 2 refused, 3 reversed, 4 the reverse
// failed, 5 committed), 1 a refusal (on stderr) or a cut answer, 64 usage.

const dbUsage = `usage: hub db core-postgres status
       hub db core-postgres upgrade|reverse|finalize --from N --to N [--no-data-check]`

// dbTimeout bounds a job (the helper's own limit is 12 h).
var dbTimeout = 13 * time.Hour

func dbMain(args []string, stdout, stderr io.Writer, sock string) int {
	if len(args) < 2 || args[0] != "core-postgres" {
		fmt.Fprintln(stderr, dbUsage)
		return 64
	}
	body := struct {
		Cmd   string `json:"cmd"`
		From  int    `json:"from"`
		To    int    `json:"to"`
		Check bool   `json:"check"`
	}{Cmd: args[1], Check: true}
	switch body.Cmd {
	case "status", "upgrade", "reverse", "finalize":
	default:
		fmt.Fprintln(stderr, dbUsage)
		return 64
	}
	rest := args[2:]
	for i := 0; i < len(rest); i++ {
		switch rest[i] {
		case "--from", "--to":
			if i+1 >= len(rest) {
				fmt.Fprintln(stderr, dbUsage)
				return 64
			}
			n, err := strconv.Atoi(rest[i+1])
			if err != nil || n < 9 || n > 99 {
				fmt.Fprintln(stderr, "a major is a number from 9 to 99")
				return 64
			}
			if rest[i] == "--from" {
				body.From = n
			} else {
				body.To = n
			}
			i++
		case "--no-data-check":
			body.Check = false
		default:
			fmt.Fprintln(stderr, dbUsage)
			return 64
		}
	}
	if body.Cmd != "status" && (body.From == 0 || body.To == 0) {
		fmt.Fprintln(stderr, dbUsage)
		return 64
	}
	if fi, err := os.Stat(sock); err != nil || fi.Mode()&os.ModeSocket == 0 {
		fmt.Fprintln(stderr, "the Hub isn't running")
		return 1
	}
	c := &http.Client{Timeout: dbTimeout, Transport: &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		var d net.Dialer
		return d.DialContext(ctx, "unix", sock)
	}}}
	b, _ := json.Marshal(body)
	res, err := c.Post("http://hub/host/db/core-postgres", "application/json", bytes.NewReader(b))
	if err != nil {
		var oe *net.OpError
		if errors.As(err, &oe) && oe.Op == "dial" {
			fmt.Fprintln(stderr, "the Hub isn't running")
		} else {
			fmt.Fprintf(stderr, "the Hub's answer was cut: %v\n", err)
		}
		return 1
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		msg, _ := io.ReadAll(io.LimitReader(res.Body, 8<<10))
		fmt.Fprintln(stderr, strings.TrimSpace(string(msg)))
		return 1
	}
	sc := bufio.NewScanner(res.Body)
	sc.Buffer(make([]byte, 64<<10), 64<<10)
	code := -1
	for sc.Scan() {
		l := sc.Text()
		if v, ok := strings.CutPrefix(l, "PCU exit="); ok {
			code, _ = strconv.Atoi(v)
			continue
		}
		fmt.Fprintln(stdout, l)
	}
	if code < 0 {
		fmt.Fprintln(stderr, "the Hub's answer was cut before the job's end: check `./portcullis db status`")
		return 1
	}
	return code
}
