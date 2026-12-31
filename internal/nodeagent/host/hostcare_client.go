package host

import (
	"context"
	"crypto/ecdsa"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"

	"golang.org/x/sys/unix"

	"github.com/portcullis/hub/internal/jsonstrict"
	na "github.com/portcullis/hub/internal/nodeagent"
)

// The node's host-care calls to nodeadm (contract §20.2), each signed with
// the node-cluster key like the join's (joinSigner): GET /v1/hostcare,
// POST /v1/hostcare/{status,maintenance,off}. The binary is
// /hostcare-<arch> on the same endpoint, unsigned (its sha256 comes from
// the signed GET).

var errNoIdentity = errors.New("the node has no node-cluster identity: nodeadm can't be reached")

// hcCall makes one signed call to <endpoint><path>.
func (a *Agent) hcCall(ctx context.Context, method, path string, body []byte) (*apiAnswer, error) {
	a.mu.Lock()
	cur, st := a.cert, a.st
	a.mu.Unlock()
	if cur == nil || st == nil || !strings.HasPrefix(st.Endpoint, "https://") {
		return nil, errNoIdentity
	}
	key, ok := cur.PrivateKey.(*ecdsa.PrivateKey)
	if !ok {
		return nil, errNoIdentity
	}
	u := strings.TrimSuffix(st.Endpoint, "/") + path
	hdr, err := joinSigner{key: key, cert: cur.Leaf.Raw, id: st.ID, now: a.cfg.Now}.headers(method, u, body)
	if err != nil {
		return nil, err
	}
	return a.call(ctx, JoinDeps{HTTP: a.cfg.HTTP}, method, u, body, hdr)
}

// hcGet is GET /v1/hostcare, decoded strictly.
func (a *Agent) hcGet(ctx context.Context) (*na.HostCareAnswer, error) {
	ans, err := a.hcCall(ctx, http.MethodGet, "/v1/hostcare", nil)
	if err != nil {
		return nil, err
	}
	if ans.status != http.StatusOK {
		return nil, fmt.Errorf("nodeadm refused the host-care read (%d): %s", ans.status, ans.text)
	}
	var q na.HostCareAnswer
	if err := jsonstrict.Decode(ans.body, &q); err != nil || q.V != 1 {
		return nil, errors.New("nodeadm's host-care answer is malformed")
	}
	return &q, nil
}

// hcSendNotice sends the local-off notice (POST /v1/hostcare/off {}):
// true on 204.
func (a *Agent) hcSendNotice(ctx context.Context) bool {
	ans, err := a.hcCall(ctx, http.MethodPost, "/v1/hostcare/off", []byte("{}"))
	if err != nil {
		a.log.Warn("host care: the local-off notice wasn't sent", "err", err.Error())
		return false
	}
	if ans.status != http.StatusNoContent {
		a.log.Warn("host care: nodeadm didn't take the local-off notice", "status", ans.status, "err", ans.text)
		return false
	}
	return true
}

// hcPendingNotice resends a pending notice once (the marker removed on
// 204); nothing without the marker.
func (a *Agent) hcPendingNotice(ctx context.Context) {
	if !a.present(hcOffPending) {
		return
	}
	if a.hcSendNotice(ctx) {
		if err := a.fs.remove(hcOffPending); err != nil {
			a.log.Warn("host care: the pending-notice marker", "err", err.Error())
		}
	}
}

// hcNotice sends the notice after a completed off; not taken → the
// pending-notice marker (the loop resends it). false when it is pending.
func (a *Agent) hcNotice(ctx context.Context) bool {
	if a.hcSendNotice(ctx) {
		if err := a.fs.remove(hcOffPending); err != nil {
			a.log.Warn("host care: the pending-notice marker", "err", err.Error())
		}
		return true
	}
	if err := a.writeMarker(hcOffPending); err != nil {
		a.log.Warn("host care: the pending-notice marker isn't written", "err", err.Error())
	}
	return false
}

// hcEndWindow ends the node's own host-care window
// (POST /v1/hostcare/maintenance {"on": false}); failures are logged (the
// window then ends at maintMax).
func (a *Agent) hcEndWindow(ctx context.Context) {
	a.hc.mu.Lock()
	a.hc.grant = nil
	a.hc.mu.Unlock()
	ans, err := a.hcCall(ctx, http.MethodPost, "/v1/hostcare/maintenance", []byte(`{"on":false}`))
	switch {
	case err != nil:
		a.log.Warn("host care: the window wasn't ended (it ends at its maximum)", "err", err.Error())
	case ans.status != http.StatusNoContent:
		a.log.Warn("host care: nodeadm didn't end the window (it ends at its maximum)", "status", ans.status, "err", ans.text)
	}
}

// archSum is the answer's hostcare sum for this architecture.
func archSum(s na.HostcareSums) (string, error) {
	sum := map[string]string{"amd64": s.AMD64, "arm64": s.ARM64}[runtime.GOARCH]
	if !sha256Re.MatchString(sum) {
		return "", fmt.Errorf("nodeadm names no hostcare binary for %s", runtime.GOARCH)
	}
	return sum, nil
}

// installHostcare installs hostcare at HostCareBinary (0755, temp +
// rename) from a root-only temp copy whose sha256 is sum: from the file
// named by from (opened without following a symlink, a regular file),
// else downloaded from nodeadm's /hostcare-<arch>. A mismatch installs
// nothing.
func (a *Agent) installHostcare(ctx context.Context, sum, from string) error {
	bin := a.fs.p(HostCareBinary)
	dir := filepath.Dir(bin)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fmt.Errorf("creating %s: %w", filepath.Dir(HostCareBinary), unwrapPath(err))
	}
	tmp := filepath.Join(dir, ".hostcare-install")
	_ = os.Remove(tmp)
	ok := false
	defer func() {
		if !ok {
			_ = os.Remove(tmp)
		}
	}()
	if from != "" {
		if err := copyNoFollow(from, tmp, maxHostcareBinary); err != nil {
			return err
		}
		if a.hcAfterCopy != nil {
			a.hcAfterCopy()
		}
		have, err := fileSHA256(tmp)
		if err != nil {
			return err
		}
		if have != sum {
			return errors.New("the hostcare binary doesn't match nodeadm's sha256: nothing was installed")
		}
	} else {
		st := a.state()
		if !strings.HasPrefix(st.Endpoint, "https://") {
			return errNoIdentity
		}
		if err := fetch(ctx, a.httpClient(), strings.TrimSuffix(st.Endpoint, "/")+"/hostcare-"+runtime.GOARCH, sum, tmp, maxHostcareBinary); err != nil {
			return err
		}
	}
	if err := os.Chmod(tmp, 0o755); err != nil {
		return err
	}
	if err := os.Rename(tmp, bin); err != nil {
		return err
	}
	ok = true
	return nil
}

// copyNoFollow copies the regular file src (no symlink followed, fstat
// checked) into a new root-only file dst.
func copyNoFollow(src, dst string, max int64) error {
	fd, err := unix.Open(src, unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_NONBLOCK|unix.O_CLOEXEC, 0)
	if err != nil {
		return fmt.Errorf("--binary-file %s: %w (a regular file, not a symlink)", src, err)
	}
	in := os.NewFile(uintptr(fd), src)
	defer in.Close()
	fi, err := in.Stat()
	if err != nil || !fi.Mode().IsRegular() {
		return fmt.Errorf("--binary-file %s is not a regular file", src)
	}
	out, err := os.OpenFile(dst, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	n, err := io.Copy(out, io.LimitReader(in, max+1))
	if cerr := out.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return fmt.Errorf("copying --binary-file: %w", err)
	}
	if n > max {
		return errors.New("--binary-file is too large")
	}
	return nil
}
