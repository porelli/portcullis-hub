package host

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"

	na "github.com/portcullis/hub/internal/nodeagent"
)

// The nodeagent's own upgrade (Task 30 fix round 1): nodeadm (only its
// client certificate, CN nodeadm.control) names the sha256 of the binary
// it serves for each architecture; a joined node whose installed binary
// differs downloads <endpoint>/nodeagent-<arch> from nodeadm's public path
// (the join's, cfg.HTTP), installs it only when its sha256 is the named
// one (a temp file in the binary's directory, 0755, renamed over it) and
// restarts its unit after the answer. The trust anchor is the same as the
// join's: nodeadm's digest-pinned image carries the binaries and their
// sums. The first node (adopted) is the CLI's: refused (409).
//
// Host care (plan 05, §20.4): the body also names hostcare's sums. A node
// with hostcare installed replaces it the same way (/hostcare-<arch>,
// temp + rename; a running hostcare keeps its old inode) without
// restarting the nodeagent (P4: a hostcare-only change answers
// "upgraded"); a node without it ignores them (P5).

// maxAgentBinary bounds the download.
const maxAgentBinary = 256 << 20

var sha256Re = regexp.MustCompile(`^[0-9a-f]{64}$`)

// UpgradeAgent is POST /v1/agent/upgrade: "current" or "upgraded", and
// whether the nodeagent binary itself changed (its unit restarts then;
// hostcare alone never restarts it: P4). hostcare is replaced only where
// it is installed and no disable is in progress (P5), under the nodeagent
// host-care lock (held: 503, nodeadm asks again).
func (a *Agent) UpgradeAgent(ctx context.Context, q na.AgentUpgrade) (string, bool, error) {
	for _, s := range []string{q.AMD64, q.ARM64, q.HostcareAMD64, q.HostcareARM64} {
		if !sha256Re.MatchString(s) {
			return "", false, errStatus(http.StatusBadRequest, "amd64, arm64, hostcare_amd64 and hostcare_arm64 must be sha256 hex digests")
		}
	}
	st := a.state()
	if st.ID == "" {
		return "", false, errStatus(http.StatusConflict, "this node has no state")
	}
	if st.Adopted {
		return "", false, errStatus(http.StatusConflict, "the first node's nodeagent is upgraded by ./portcullis up on its host")
	}
	want := map[string]string{"amd64": q.AMD64, "arm64": q.ARM64}[runtime.GOARCH]
	if want == "" {
		return "", false, errStatus(http.StatusConflict, "no nodeagent for %s", runtime.GOARCH)
	}
	if !strings.HasPrefix(st.Endpoint, "https://") {
		return "", false, errStatus(http.StatusConflict, "this node has no nodeadm endpoint")
	}
	hcUpgraded, err := a.upgradeHostcare(ctx, map[string]string{"amd64": q.HostcareAMD64, "arm64": q.HostcareARM64}[runtime.GOARCH])
	if err != nil {
		return "", false, err
	}
	if have, err := fileSHA256(a.fs.p(AgentBinary)); err == nil && have == want {
		if hcUpgraded {
			return "upgraded", false, nil
		}
		return "current", false, nil
	}
	bin := a.fs.p(AgentBinary)
	tmp := filepath.Join(filepath.Dir(bin), ".nodeagent-upgrade")
	_ = os.Remove(tmp)
	if err := fetch(ctx, a.httpClient(), strings.TrimSuffix(st.Endpoint, "/")+"/nodeagent-"+runtime.GOARCH, want, tmp, maxAgentBinary); err != nil {
		_ = os.Remove(tmp)
		return "", false, errStatus(http.StatusBadGateway, "%v", err)
	}
	if err := os.Chmod(tmp, 0o755); err != nil {
		_ = os.Remove(tmp)
		return "", false, err
	}
	if err := os.Rename(tmp, bin); err != nil {
		_ = os.Remove(tmp)
		return "", false, err
	}
	a.log.Info("nodeagent upgraded", "sha256", want)
	return "upgraded", true, nil
}

// upgradeHostcare replaces HostCareBinary with nodeadm's when it is
// installed, differs from sum and no disable is in progress: whether it
// was replaced (a running hostcare keeps its old inode).
func (a *Agent) upgradeHostcare(ctx context.Context, sum string) (bool, error) {
	if !a.present(HostCareBinary) || a.present(hcDisabling) {
		return false, nil
	}
	if have, err := fileSHA256(a.fs.p(HostCareBinary)); err == nil && have == sum {
		return false, nil
	}
	rel, err := a.hcLock(ctx, 0)
	if err != nil {
		return false, errStatus(http.StatusServiceUnavailable, "%v", err)
	}
	defer rel()
	// Again under the lock: a disable may have finished meanwhile.
	if !a.present(HostCareBinary) || a.present(hcDisabling) {
		return false, nil
	}
	if err := a.installHostcare(ctx, sum, ""); err != nil {
		return false, errStatus(http.StatusBadGateway, "%v", err)
	}
	a.log.Info("hostcare upgraded", "sha256", sum)
	return true, nil
}

// restartSelf restarts the unit (the new binary runs from its start).
func (a *Agent) restartSelf(ctx context.Context) {
	if _, err := a.cfg.Run.Run(ctx, Cmd{Name: "systemctl", Args: []string{"restart", "--no-block", UnitName}}); err != nil {
		a.log.Warn("the upgraded nodeagent isn't restarted (it runs at the next start)", "err", err.Error())
	}
}

func (a *Agent) httpClient() *http.Client {
	if a.cfg.HTTP != nil {
		return a.cfg.HTTP
	}
	return http.DefaultClient
}

func fileSHA256(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}
