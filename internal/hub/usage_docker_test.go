//go:build docker

package hub

import (
	"context"
	"fmt"
	"os/exec"
	"strings"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/runtime"
)

// TestDockerUsageHelper: the usage helper on a named volume (the real
// Hub-shaped image): the report decodes with alloc_bytes > 0; inside the
// same spec a write to /vol fails and the only effective capability is
// DAC_READ_SEARCH; nothing is left behind.
func TestDockerUsageHelper(t *testing.T) {
	c := dockerOrSkip(t)
	h := dockerHub(t, c)
	name := fmt.Sprintf("pcusagetest-%d", time.Now().UnixNano())
	dockerCLI(t, "volume", "create", name)
	t.Cleanup(func() { exec.Command("docker", "volume", "rm", "-f", name).Run() })
	dockerCLI(t, "run", "--rm", "--network", "none", "-v", name+":/v", HelperImage, "sh", "-c",
		"mkdir -p /v/d && head -c 1048576 /dev/zero > /v/d/f && ln /v/d/f /v/d/g && chown -R 1000:1000 /v/d && chmod 0700 /v/d")
	ctx := context.Background()
	r := fixerRun{Mode: "usage", Volume: runtime.VolumeMount{Name: name}, Opts: usageCaps}
	rep, err := h.runUsageFixer(ctx, r)
	if err != nil {
		t.Fatalf("usage: %v", err)
	}
	if rep.Mode != "usage" || rep.AllocBytes < 1<<20 || rep.HardLinks.N != 2 || rep.Failed.N != 0 || rep.IOIdle == nil || rep.TotalBytes == 0 {
		t.Errorf("report = alloc %d hard links %d failed %d io_idle %v total %d", rep.AllocBytes, rep.HardLinks.N, rep.Failed.N, rep.IOIdle, rep.TotalBytes)
	}
	// The same spec, another command: the mount is read-only and the
	// capabilities are exactly DAC_READ_SEARCH (bit 2).
	s := r.Spec(h.fixerImage, fixerBinary)
	s.Cmd = []string{"/bin/sh", "-c", "touch /vol/x 2>/dev/null; echo rc=$?; grep CapEff /proc/self/status"}
	res, err := c.RunHelper(ctx, s, nil)
	if err != nil {
		t.Fatal(err)
	}
	out := string(res.Stdout)
	if !strings.Contains(out, "rc=1") || !strings.Contains(out, "CapEff:\t0000000000000004") {
		t.Errorf("inside the helper: %q", out)
	}
	left := dockerCLI(t, "ps", "-a", "-q", "--filter", "label=io.portcullis.hub.helper=usage:"+name)
	if left != "" {
		t.Errorf("helpers left: %s", left)
	}
}

// TestDockerEngineImages: the real engine's image list with shared sizes
// and its containers: a stopped container's image lists it; an image
// committed from a removed container lists none, has its tag, and its
// shared part is the base it shares with the helper image (0 < shared <
// size).
func TestDockerEngineImages(t *testing.T) {
	c := dockerOrSkip(t)
	n := time.Now().UnixNano()
	stopped, tmp, tag := fmt.Sprintf("pcimgtest-s-%d", n), fmt.Sprintf("pcimgtest-t-%d", n), fmt.Sprintf("pcimgtest:%d", n)
	t.Cleanup(func() {
		exec.Command("docker", "rm", "-f", stopped, tmp).Run()
		exec.Command("docker", "rmi", "-f", tag).Run()
	})
	sid := dockerCLI(t, "create", "--network", "none", "--name", stopped, HelperImage, "true")
	dockerCLI(t, "run", "--network", "none", "--name", tmp, HelperImage, "sh", "-c", "head -c 262144 /dev/urandom > /f")
	dockerCLI(t, "commit", tmp, tag)
	dockerCLI(t, "rm", tmp)
	base := strings.TrimPrefix(dockerCLI(t, "image", "inspect", "-f", "{{.Id}}", HelperImage), "sha256:")
	mine := strings.TrimPrefix(dockerCLI(t, "image", "inspect", "-f", "{{.Id}}", tag), "sha256:")
	imgs, err := c.EngineImages(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	var b, m *runtime.EngineImage
	for i := range imgs {
		switch imgs[i].ID {
		case base:
			b = &imgs[i]
		case mine:
			m = &imgs[i]
		}
	}
	if b == nil || m == nil {
		t.Fatalf("images %s / %s not listed (%d images)", base, mine, len(imgs))
	}
	found := false
	for _, id := range b.Containers {
		found = found || id == sid
	}
	if !found {
		t.Errorf("the helper image's containers %v miss %s", b.Containers, sid)
	}
	if len(m.Containers) != 0 || !m.Tagged || m.SharedSize <= 0 || m.SharedSize >= m.Size || m.Size-m.SharedSize < 200<<10 {
		t.Errorf("committed image = %+v", *m)
	}
}
