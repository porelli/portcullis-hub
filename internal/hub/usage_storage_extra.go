package hub

// The storage view's engine-wide figures (contract §11.11 "Images" and
// "App backups"): the engine's images no listed item measures — core's,
// other containers' and unused ones — from one image list per run, and
// the Hub's own instance backups, walked in its data directory. Both are
// measured by a full run only, on the primary only, and kept in the
// storage cache with the rest.

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"time"

	"golang.org/x/sys/unix"

	"github.com/portcullis/hub/internal/runtime"
)

// ImageGroup is a set of the engine's images: how many, how many have no
// tag, and their size. Bytes counts each image's own layers only (its
// size minus the layers it shares with any other image): a lower bound,
// nil when the engine doesn't report shared sizes. BytesMax sums their
// sizes (a layer two of them share counted twice): an upper bound.
type ImageGroup struct {
	Count    int    `json:"count"`
	Untagged int    `json:"untagged"`
	Bytes    *int64 `json:"bytes"`
	BytesMax int64  `json:"bytes_max"`
}

// imagesEntry is one server's image list, grouped: Core used by core's
// containers (or the Hub's helpers) and no app's; Other used only by
// containers Portcullis doesn't list; Unused by no container at all.
// Images an app's container uses are its image items (not here).
type imagesEntry struct {
	MeasuredAt time.Time  `json:"measured_at"`
	Error      string     `json:"error,omitempty"`
	Total      int        `json:"total"`
	Core       ImageGroup `json:"core"`
	Other      ImageGroup `json:"other"`
	Unused     ImageGroup `json:"unused"`
}

// ImagesView is imagesEntry with its server (StorageView.Images).
type ImagesView struct {
	Server     string     `json:"server"`
	MeasuredAt *time.Time `json:"measured_at"`
	Error      string     `json:"error,omitempty"`
	Total      int        `json:"total"`
	Core       ImageGroup `json:"core"`
	Other      ImageGroup `json:"other"`
	Unused     ImageGroup `json:"unused"`
}

// backupsEntry is the Hub's backups directory as last measured.
type backupsEntry struct {
	MeasuredAt time.Time `json:"measured_at"`
	Error      string    `json:"error,omitempty"`
	AllocBytes int64     `json:"alloc_bytes"`
	Archives   int       `json:"archives"`
	Partial    bool      `json:"partial,omitempty"`
	Dev        uint64    `json:"dev"`
}

// BackupsStorage is StorageView.Backups: the instance backups under the
// Hub's data directory (every regular file there, its allocated size),
// the archives among them, the filesystem (dev) they are on, and Inside:
// the core volume item whose figure already holds them (the Hub's data
// volume; "" when none is listed), so a view counts them once.
type BackupsStorage struct {
	AllocBytes *int64     `json:"alloc_bytes"`
	Archives   int        `json:"archives"`
	Partial    bool       `json:"partial"`
	Dev        *uint64    `json:"dev,omitempty"`
	Inside     string     `json:"inside,omitempty"`
	MeasuredAt *time.Time `json:"measured_at"`
	Error      string     `json:"error,omitempty"`
}

// groupImages groups the engine's images (see imagesEntry). app / core:
// the containers' ids of each kind. sharedKnown false: the engine's
// SharedSize isn't trusted (Podman), every Bytes is nil.
func groupImages(imgs []runtime.EngineImage, app, core map[string]bool, sharedKnown bool) imagesEntry {
	e := imagesEntry{Total: len(imgs)}
	add := func(g *ImageGroup, im runtime.EngineImage) {
		if g.Count == 0 {
			var z int64
			g.Bytes = &z
		}
		g.Count++
		if !im.Tagged {
			g.Untagged++
		}
		g.BytesMax = satAddI64(g.BytesMax, im.Size)
		if g.Bytes != nil {
			if !sharedKnown || im.SharedSize < 0 {
				g.Bytes = nil
			} else {
				own := max(im.Size-min(im.SharedSize, im.Size), 0)
				n := satAddI64(*g.Bytes, own)
				g.Bytes = &n
			}
		}
	}
	for _, im := range imgs {
		isApp, isCore := false, false
		for _, c := range im.Containers {
			isApp = isApp || app[c]
			isCore = isCore || core[c]
		}
		switch {
		case isApp:
		case isCore:
			add(&e.Core, im)
		case len(im.Containers) > 0:
			add(&e.Other, im)
		default:
			add(&e.Unused, im)
		}
	}
	return e
}

func satAddI64(a, b int64) int64 {
	if b > 0 && a > (1<<62)-b {
		return 1 << 62
	}
	return a + b
}

// measureImages lists the primary engine's images (a full run only).
func (h *Hub) measureImages(ctx context.Context) imagesEntry {
	s := h.usage
	now := s.now()
	if h.rt.Kind() == runtime.KindKubernetes {
		return imagesEntry{MeasuredAt: now, Error: "not measured on Kubernetes"}
	}
	l, ok := unwrapRT(h.rt).(runtime.ImageLister)
	if !ok {
		return imagesEntry{MeasuredAt: now, Error: "not measured: the runtime can't list its images"}
	}
	insts := h.usageInstances()
	app, core := map[string]bool{}, map[string]bool{}
	s.mu.RLock()
	for _, c := range s.conts {
		if c.Server != "" {
			continue
		}
		switch c.Kind {
		case usageApp:
			if in, ok := insts[c.Group]; ok && in.Server == "" {
				app[c.ID] = true
			}
		case usageCore, usageHelper:
			core[c.ID] = true
		}
	}
	s.mu.RUnlock()
	imgs, err := l.EngineImages(ctx)
	if err != nil {
		return imagesEntry{MeasuredAt: now, Error: usageErrText(err)}
	}
	e := groupImages(imgs, app, core, h.rt.Kind() != runtime.KindPodman)
	e.MeasuredAt = now
	return e
}

// backupsMaxEntries caps the backups walk (instance dirs and their files).
const backupsMaxEntries = 100000

// measureBackups walks <data>/backups two levels deep (instance dirs,
// then their files; nothing followed, nothing opened): every regular
// file's allocated size. A missing directory is 0 bytes.
func (h *Hub) measureBackups() backupsEntry {
	e := backupsEntry{MeasuredAt: h.usage.now()}
	dir := h.backupsDir()
	if dev, _, total, err := statDir(dir); err == nil && total > 0 {
		e.Dev = dev
	} else if errors.Is(err, os.ErrNotExist) {
		if dev, _, total, err := statDir(h.cfg.DataDir); err == nil && total > 0 {
			e.Dev = dev
			return e
		}
		e.Error = "measurement failed"
		return e
	} else {
		e.Error = "measurement failed"
		return e
	}
	n := 0
	dirs, err := os.ReadDir(dir)
	if err != nil {
		e.Error = "measurement failed"
		return e
	}
	for _, d := range dirs {
		if !d.IsDir() {
			continue
		}
		files, err := os.ReadDir(filepath.Join(dir, d.Name()))
		if err != nil {
			e.Partial = true
			continue
		}
		for _, f := range files {
			if n++; n > backupsMaxEntries {
				e.Partial = true
				return e
			}
			if !f.Type().IsRegular() {
				continue
			}
			var st unix.Stat_t
			if err := unix.Lstat(filepath.Join(dir, d.Name(), f.Name()), &st); err != nil {
				e.Partial = true
				continue
			}
			e.AllocBytes = satAddI64(e.AllocBytes, st.Blocks*512)
			if archiveRe.MatchString(d.Name() + "/" + f.Name()) {
				e.Archives++
			}
		}
	}
	return e
}
