package hub

import (
	"context"
	"errors"
	"github.com/portcullis/hub/internal/templates"
	"path/filepath"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/runtime"
	"github.com/portcullis/hub/internal/state"
)

// The fake engine's upgrade-job side (docker backend's jobEngine): files
// read out of a never-started helper's mounted volume, and jobs answered
// by a test function (which may change the fake volume's files).

type jobCall struct {
	Spec runtime.JobSpec
}

type jobFake struct {
	mu    sync.Mutex
	fn    func(s runtime.JobSpec, onLine func(string)) (*runtime.JobResult, error)
	calls []jobCall
}

var jobFakes sync.Map // *fakeEngine → *jobFake

func (e *fakeEngine) jobs() *jobFake {
	v, _ := jobFakes.LoadOrStore(e, &jobFake{})
	return v.(*jobFake)
}

func (e *fakeEngine) setJob(fn func(s runtime.JobSpec, onLine func(string)) (*runtime.JobResult, error)) {
	j := e.jobs()
	j.mu.Lock()
	j.fn = fn
	j.mu.Unlock()
}

func (e *fakeEngine) jobCalls() []jobCall {
	j := e.jobs()
	j.mu.Lock()
	defer j.mu.Unlock()
	return append([]jobCall(nil), j.calls...)
}

func (e *fakeEngine) RunJob(_ context.Context, s runtime.JobSpec, onLine func(string)) (*runtime.JobResult, error) {
	j := e.jobs()
	j.mu.Lock()
	j.calls = append(j.calls, jobCall{Spec: s})
	fn := j.fn
	j.mu.Unlock()
	if fn == nil {
		return nil, errors.New("no job function")
	}
	return fn(s, onLine)
}

func (e *fakeEngine) ReadVolumeFiles(_ context.Context, id, root string, paths []string, max int64) (map[string]runtime.VolumeFile, error) {
	v := e.vol()
	v.vmu.Lock()
	defer v.vmu.Unlock()
	fv, _, err := v.mountAt(id, root)
	if err != nil {
		return nil, err
	}
	out := map[string]runtime.VolumeFile{}
	for _, p := range paths {
		f, ok := fv.files[p]
		if !ok || f.Dir {
			continue
		}
		if int64(len(f.Body)) > max {
			return nil, errors.New("too large")
		}
		out[p] = runtime.VolumeFile{Data: []byte(f.Body), UID: f.UID, GID: f.GID, Mode: f.Mode}
	}
	return out, nil
}

// setVolumeFile writes (or, body "\x00", removes) a file in a fake volume.
func (e *fakeEngine) setVolumeFile(volume, name, body string, uid int) {
	v := e.vol()
	v.vmu.Lock()
	defer v.vmu.Unlock()
	fv := v.volumes[volume]
	if fv == nil {
		panic("no volume " + volume)
	}
	if body == "\x00" {
		delete(fv.files, name)
		return
	}
	fv.files[name] = fakeFile{Name: name, Mode: 0600, UID: uid, GID: uid, Body: body}
}

func (e *fakeEngine) volumeFile(volume, name string) (string, bool) {
	v := e.vol()
	v.vmu.Lock()
	defer v.vmu.Unlock()
	fv := v.volumes[volume]
	if fv == nil {
		return "", false
	}
	f, ok := fv.files[name]
	return f.Body, ok
}

// ── the db template fixture ────────────────────────────────

const (
	pg17Img = "postgres:17.12-alpine@sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	pg18Img = "postgres:18.7-alpine@sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"
	vikVol  = "portcullis-vik_vik-db-data"
)

// vikManifest is the db fixture's manifest at major (runsWith and
// upgradeFrom: YAML flow lists, "" = omitted).
func vikManifest(major int, runsWith, upgradeFrom string) string {
	m := `name: Vik
category: productivity
ai: {unsupported: "test fixture"}
auth:
  method: forward-auth
  group_access: true
  access_group: users_vik
databases:
  - service: vik-db
    engine: postgres
    major: ` + strconv.Itoa(major) + `
    volume: vik-db-data
    data_path: ` + pgPath(major) + `
    clients: [vik-init]
`
	if runsWith != "" {
		m += "    runs_with: " + runsWith + "\n"
	}
	if upgradeFrom != "" {
		m += "    upgrade_from: " + upgradeFrom + "\n"
	}
	return m
}

func pgPath(major int) string {
	if major >= 18 {
		return "/var/lib/postgresql"
	}
	return "/var/lib/postgresql/data"
}

func vikCompose(major int) string {
	img := pg17Img
	if major >= 18 {
		img = pg18Img
	}
	return "services:\n  web:\n    image: nginx\n    labels:\n      traefik.http.routers.vik.rule: Host(`vik.${PORTCULLIS_DOMAIN}`)\n      traefik.http.routers.vik.entrypoints: websecure\n      traefik.http.routers.vik.middlewares: portcullis-auth@docker,portcullis-groups@docker\n" +
		"  vik-db:\n    image: " + img + "\n    volumes:\n      - vik-db-data:" + pgPath(major) + "\n" +
		"  vik-init:\n    image: " + img + "\nvolumes:\n  vik-db-data: {}\n"
}

func vikFiles(major int, runsWith, upgradeFrom string) map[string]string {
	return map[string]string{"manifest.yaml": vikManifest(major, runsWith, upgradeFrom), "compose.yml": vikCompose(major)}
}

// setDataVersion records vik-db's data version.
func setDataVersion(h *Hub, id string, major int, image, path string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.recordDataVersionLocked(id, "vik-db", state.DataVersion{Engine: "postgres", Major: templates.PG(major), Image: image, DataPath: path, Source: state.DataStart})
}

// markInstalled gives default instance id a finished enable record: it is
// installed (listed's rule) without starting anything, as an instance
// whose data has a recorded version is.
func markInstalled(h *Hub, id string) {
	h.recordOp(id, OpRecord{Op: OpEnable, OK: true, At: time.Now().UTC()})
}

func writeTpl(t *testing.T, dir string, files map[string]string) {
	t.Helper()
	for n, c := range files {
		writeFile(t, filepath.Join(dir, n), c)
	}
}
