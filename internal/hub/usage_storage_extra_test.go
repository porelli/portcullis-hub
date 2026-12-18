package hub

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/portcullis/hub/internal/runtime"
)

func i64v(p *int64) any {
	if p == nil {
		return nil
	}
	return *p
}

// TestGroupImages: an image an app's container uses is none of the
// groups (its image item counts it); core's (or a helper's) and no
// app's is core; any other container's is other; none is unused. Bytes
// is each image's size less its shared part (a lower bound), nil as soon
// as one member's shared size is unknown or not trusted.
func TestGroupImages(t *testing.T) {
	imgs := []runtime.EngineImage{
		{ID: "app", Size: 500, SharedSize: 100, Tagged: true, Containers: []string{"a1", "h1"}},
		{ID: "core", Size: 300, SharedSize: 100, Tagged: true, Containers: []string{"h1"}},
		{ID: "other", Size: 80, SharedSize: 0, Tagged: true, Containers: []string{"x1"}},
		{ID: "old1", Size: 400, SharedSize: 300, Tagged: true},
		{ID: "old2", Size: 200, SharedSize: 300}, // shared above size: 0 own
		{ID: "old3", Size: 100, SharedSize: 0},
	}
	app, core := map[string]bool{"a1": true}, map[string]bool{"h1": true}
	e := groupImages(imgs, app, core, true)
	if e.Total != 6 {
		t.Errorf("total = %d", e.Total)
	}
	if e.Core.Count != 1 || i64v(e.Core.Bytes) != int64(200) || e.Core.BytesMax != 300 {
		t.Errorf("core = %+v %v", e.Core, i64v(e.Core.Bytes))
	}
	if e.Other.Count != 1 || i64v(e.Other.Bytes) != int64(80) || e.Other.BytesMax != 80 {
		t.Errorf("other = %+v %v", e.Other, i64v(e.Other.Bytes))
	}
	if e.Unused.Count != 3 || e.Unused.Untagged != 2 || i64v(e.Unused.Bytes) != int64(200) || e.Unused.BytesMax != 700 {
		t.Errorf("unused = %+v %v", e.Unused, i64v(e.Unused.Bytes))
	}
	// An empty group has no bytes figure at all (0 images, 0 bytes).
	if g := groupImages(nil, app, core, true); g.Unused.Bytes != nil || g.Unused.Count != 0 {
		t.Errorf("empty = %+v", g.Unused)
	}
	// Podman: shared sizes not trusted.
	if p := groupImages(imgs, app, core, false); p.Unused.Bytes != nil || p.Unused.BytesMax != 700 {
		t.Errorf("podman unused = %+v", p.Unused)
	}
	// One unknown shared size: the group's lower bound is unknown.
	imgs = append(imgs, runtime.EngineImage{ID: "old4", Size: 10, SharedSize: -1})
	if u := groupImages(imgs, app, core, true).Unused; u.Bytes != nil || u.BytesMax != 710 || u.Count != 4 {
		t.Errorf("unknown shared = %+v", u)
	}
}

// storageExtrasEnv: the storage env with the Hub's own container (core,
// service hub, portcullis_hub_data at the data directory) and an engine
// image list.
func storageExtrasEnv(t *testing.T) *storageEnv {
	t.Helper()
	e := newStorageEnv(t)
	h := e.h
	e.rt.Lock()
	e.rt.Volumes["portcullis_hub_data"] = vol("portcullis_hub_data", "portcullis")
	e.rt.Infos["hub1"] = runtime.UnitInfo{ID: "hub1", Mounts: []runtime.Mount{{Type: "volume", Name: "portcullis_hub_data", Destination: h.cfg.DataDir}}}
	e.rt.EngineImageList = []runtime.EngineImage{
		{ID: "ia", Size: 1 << 20, SharedSize: 0, Tagged: true, Containers: []string{"a1"}},
		{ID: "ihub", Size: 300, SharedSize: 100, Tagged: true, Containers: []string{"hub1"}},
		{ID: "iold", Size: 5000, SharedSize: 1000},
	}
	units := append([]runtime.Unit(nil), e.rt.Units...)
	e.rt.Unlock()
	a1 := units[0]
	b1 := units[1]
	hub1 := uunit("hub1", "portcullis", "hub", 1, "running")
	hub1.Image = "hub:edge"
	e.setUnits(a1, b1, hub1)
	e.stats("hub1", 1, 1)
	e.sweep()
	return e
}

func writeBackup(t *testing.T, h *Hub, rel string, n int) {
	t.Helper()
	p := filepath.Join(h.backupsDir(), rel)
	if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, make([]byte, n), 0o600); err != nil {
		t.Fatal(err)
	}
}

// TestStorageImagesAndBackups: a full run lists the engine's images and
// walks the backups; the view groups them, names the data volume the
// backups are inside of and their disk. An instance's run keeps both.
func TestStorageImagesAndBackups(t *testing.T) {
	e := storageExtrasEnv(t)
	h := e.h
	writeBackup(t, h, "a/20261201T000000Z.tar", 64<<10)
	writeBackup(t, h, "a/20261202T000000Z.tar", 64<<10)
	writeBackup(t, h, "b/stray.tmp", 4096)
	if _, _, err := e.measure(t, ""); err != nil {
		t.Fatal(err)
	}
	v := h.UsageStorage()
	if len(v.Images) != 1 {
		t.Fatalf("images = %+v", v.Images)
	}
	im := v.Images[0]
	if im.Server != "primary" || im.Error != "" || im.Total != 3 || im.MeasuredAt == nil {
		t.Errorf("images = %+v", im)
	}
	if im.Core.Count != 1 || i64v(im.Core.Bytes) != int64(200) || im.Unused.Count != 1 || im.Unused.Untagged != 1 || i64v(im.Unused.Bytes) != int64(4000) || im.Unused.BytesMax != 5000 || im.Other.Count != 0 {
		t.Errorf("groups: core %+v unused %+v other %+v", im.Core, im.Unused, im.Other)
	}
	b := v.Backups
	if b == nil || b.Error != "" || b.AllocBytes == nil || *b.AllocBytes < 128<<10 || b.Archives != 2 || b.Dev == nil || b.Inside != "portcullis_hub_data" {
		t.Fatalf("backups = %+v", b)
	}
	// An instance's run measures neither: the previous figures stay.
	e.rt.Lock()
	e.rt.EngineImageList = nil
	e.rt.Unlock()
	writeBackup(t, h, "a/20261203T000000Z.tar", 64<<10)
	if _, _, err := e.measure(t, "a"); err != nil {
		t.Fatal(err)
	}
	v = h.UsageStorage()
	if len(v.Images) != 1 || v.Images[0].Error != "" || v.Backups == nil || v.Backups.Archives != 2 {
		t.Errorf("after an instance's run: images %+v backups %+v", v.Images, v.Backups)
	}
	// The next full run: the engine can't list (a reason, no figures);
	// the third archive is counted.
	if _, _, err := e.measure(t, ""); err != nil {
		t.Fatal(err)
	}
	v = h.UsageStorage()
	if len(v.Images) != 1 || v.Images[0].Error == "" || v.Images[0].Unused.Count != 0 || v.Backups.Archives != 3 {
		t.Errorf("after a failed list: images %+v backups %+v", v.Images, v.Backups)
	}
}

// TestStorageBackupsNotInside: no core volume at the
// data directory: inside is empty (the backups aren't in core's figure).
// No backups directory at all: 0 bytes on the data directory's disk.
func TestStorageBackupsNotInside(t *testing.T) {
	e := newStorageEnv(t)
	if _, _, err := e.measure(t, ""); err != nil {
		t.Fatal(err)
	}
	b := e.h.UsageStorage().Backups
	if b == nil || b.Inside != "" || b.AllocBytes == nil || *b.AllocBytes != 0 || b.Dev == nil || b.Archives != 0 {
		t.Errorf("backups = %+v", b)
	}
}

// TestStorageStopSkipsImages: a Stop before the end keeps the previous
// image list and backups (none yet: nil, never an empty figure).
func TestStorageStopSkipsImages(t *testing.T) {
	e := storageExtrasEnv(t)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, _, err := e.h.measureStorage(ctx, ""); err == nil {
		t.Fatal("a stopped run without an error")
	}
	v := e.h.UsageStorage()
	if len(v.Images) != 0 || v.Backups != nil {
		t.Errorf("after a Stop: images %+v backups %+v", v.Images, v.Backups)
	}
}

// TestStorageImagesKubernetes: never listed on Kubernetes, a reason.
func TestStorageImagesKubernetes(t *testing.T) {
	e := newStorageEnv(t)
	e.rt.K = runtime.KindKubernetes
	ie := e.h.measureImages(context.Background())
	if ie.Error != "not measured on Kubernetes" || ie.Total != 0 {
		t.Errorf("kubernetes = %+v", ie)
	}
}
