package kube

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	corev1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"

	"github.com/portcullis/hub/internal/runtime"
)

// Database upgrade jobs on Kubernetes (contract §13.19 "The helper image
// and job", §6 "Upgrade jobs"; database upgrades plan 4 part C). A job is
// one bare pod in the apps namespace, owned by its instance:
//   - the pinned image (by digest), its entrypoint / command, the data's
//     owner as runAsUser / runAsGroup (never root, runAsNonRoot), no
//     privilege escalation, every capability dropped, a read-only root,
//     RuntimeDefault seccomp, no ServiceAccount token, no service links;
//   - exactly one PVC, the instance's own (its claim <instance>--…),
//     read-write at the job's mount, and memory-backed emptyDirs for the
//     tmpfs mounts;
//   - no network label: the apps namespace's default deny is its whole
//     network (the Hub's NetworkPolicies select instance services only);
//   - the memory limit and activeDeadlineSeconds (the job's timeout);
//   - labelled portcullis.io/dbjob (the start-up sweep removes leftovers).
// Its log is followed line by line; it is deleted always. A read of the
// data's version files is a read-only volume helper exec'ing `hub volcopy
// read` (VolumeRead).

// LabelDBJob marks a database upgrade job's pod.
const LabelDBJob = "portcullis.io/dbjob"

// dbJobUserRe: a numeric uid:gid whose uid is never 0.
var dbJobUserRe = regexp.MustCompile(`^([1-9][0-9]{0,9}):([0-9]{1,10})$`)

var digestRefRe = regexp.MustCompile(`^[a-z0-9][a-z0-9._/:-]*@sha256:[0-9a-f]{64}$`)

// dbJobInstance is the instance of a job label "dbupgrade:<instance>".
func dbJobInstance(label string) (string, error) {
	inst, ok := strings.CutPrefix(label, "dbupgrade:")
	if !ok || inst == "" || !instanceIDRe.MatchString(inst) {
		return "", fmt.Errorf("job label %q isn't dbupgrade:<instance>", label)
	}
	return inst, nil
}

var instanceIDRe = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$`)

func cleanAbs(p string) bool {
	if !strings.HasPrefix(p, "/") || p == "/" {
		return false
	}
	for _, e := range strings.Split(p[1:], "/") {
		if e == "" || e == "." || e == ".." {
			return false
		}
	}
	return true
}

// dbJobPod is the job's pod (see the file's header); refused specs answer
// an error before anything is created.
func (b *Backend) dbJobPod(s runtime.JobSpec) (*corev1.Pod, error) {
	inst, err := dbJobInstance(s.Label)
	if err != nil {
		return nil, err
	}
	m := dbJobUserRe.FindStringSubmatch(s.User)
	switch {
	case !digestRefRe.MatchString(s.Image):
		return nil, fmt.Errorf("job image %q is not pinned by digest", s.Image)
	case m == nil:
		return nil, fmt.Errorf("job user %q must be a numeric non-root uid:gid", s.User)
	case s.Memory <= 0 || s.Timeout <= 0:
		return nil, errors.New("job needs memory and timeout limits")
	case !strings.HasPrefix(s.Volume.Name, inst+"--"):
		return nil, fmt.Errorf("job volume %q isn't instance %s's claim", s.Volume.Name, inst)
	case !cleanAbs(s.Volume.Target):
		return nil, fmt.Errorf("job volume target %q is not an absolute, clean path", s.Volume.Target)
	}
	if len(s.Entrypoint) > 0 && !cleanAbs(s.Entrypoint[0]) {
		return nil, errors.New("job entrypoint must start with an absolute path")
	}
	uid, _ := strconv.ParseInt(m[1], 10, 64)
	gid, _ := strconv.ParseInt(m[2], 10, 64)
	t, f := true, false
	mem := *resourceQuantity(s.Memory)
	c := corev1.Container{Name: "job", Image: s.Image, ImagePullPolicy: corev1.PullIfNotPresent,
		Command: slices.Clone(s.Entrypoint), Args: slices.Clone(s.Cmd),
		SecurityContext: &corev1.SecurityContext{RunAsUser: &uid, RunAsGroup: &gid, RunAsNonRoot: &t, AllowPrivilegeEscalation: &f,
			ReadOnlyRootFilesystem: &t, Capabilities: &corev1.Capabilities{Drop: []corev1.Capability{"ALL"}},
			SeccompProfile: &corev1.SeccompProfile{Type: corev1.SeccompProfileTypeRuntimeDefault}},
		Resources:    corev1.ResourceRequirements{Limits: corev1.ResourceList{corev1.ResourceMemory: mem}, Requests: corev1.ResourceList{corev1.ResourceMemory: mem}},
		VolumeMounts: []corev1.VolumeMount{{Name: "data", MountPath: s.Volume.Target}},
	}
	for _, e := range s.Env {
		k, v, ok := strings.Cut(e, "=")
		if !ok || k == "" {
			return nil, fmt.Errorf("job env %q isn't NAME=value", e)
		}
		c.Env = append(c.Env, corev1.EnvVar{Name: k, Value: v})
	}
	vols := []corev1.Volume{{Name: "data", VolumeSource: corev1.VolumeSource{PersistentVolumeClaim: &corev1.PersistentVolumeClaimVolumeSource{ClaimName: s.Volume.Name}}}}
	targets := make([]string, 0, len(s.Tmpfs))
	for tg := range s.Tmpfs {
		targets = append(targets, tg)
	}
	slices.Sort(targets)
	for i, tg := range targets {
		if !cleanAbs(tg) || tg == s.Volume.Target || s.Tmpfs[tg] <= 0 {
			return nil, fmt.Errorf("job tmpfs %q: want an absolute, clean, distinct path and a size", tg)
		}
		n := fmt.Sprintf("tmp-%d", i)
		vols = append(vols, corev1.Volume{Name: n, VolumeSource: corev1.VolumeSource{EmptyDir: &corev1.EmptyDirVolumeSource{Medium: corev1.StorageMediumMemory, SizeLimit: resourceQuantity(s.Tmpfs[tg])}}})
		c.VolumeMounts = append(c.VolumeMounts, corev1.VolumeMount{Name: n, MountPath: tg})
	}
	deadline := int64(s.Timeout / time.Second)
	if deadline < 1 {
		deadline = 1
	}
	return &corev1.Pod{
		ObjectMeta: metav1.ObjectMeta{Name: joinName(inst, "dbjob-"+randSuffix(), ""), Namespace: b.cfg.Namespace,
			Labels: map[string]string{LabelInstance: inst, LabelOwner: OwnerHub, LabelDBJob: "true"}},
		Spec: corev1.PodSpec{
			AutomountServiceAccountToken: &f,
			EnableServiceLinks:           &f,
			RestartPolicy:                corev1.RestartPolicyNever,
			ActiveDeadlineSeconds:        &deadline,
			// The instance's own data, its app stopped: never preempted by
			// a newer app, never preempting one (portcullis-low).
			PriorityClassName: PriorityClassName(runtime.PriorityLow),
			Containers:        []corev1.Container{c},
			Volumes:           vols,
			SecurityContext: &corev1.PodSecurityContext{RunAsUser: &uid, RunAsGroup: &gid, RunAsNonRoot: &t,
				SeccompProfile: &corev1.SeccompProfile{Type: corev1.SeccompProfileTypeRuntimeDefault}},
		},
	}, nil
}

// dbJobOutputMax bounds the output a job's result keeps (the Docker
// runtime's MaxRunStdout).
const dbJobOutputMax = 256 << 10

// RunJob runs a database upgrade job (runtime.JobSpec) as a pod: created,
// its log followed (onLine per line), waited for until it ends, the ctx
// ends or its timeout passes, and deleted always. A non-zero exit is not
// an error (ExitCode).
func (b *Backend) RunJob(ctx context.Context, s runtime.JobSpec, onLine func(string)) (*runtime.JobResult, error) {
	if err := b.gate(); err != nil {
		return nil, err
	}
	p, err := b.dbJobPod(s)
	if err != nil {
		return nil, err
	}
	pods := b.cfg.Client.CoreV1().Pods(b.cfg.Namespace)
	if _, err := pods.Create(ctx, p, metav1.CreateOptions{FieldManager: FieldManager}); err != nil {
		return nil, fmt.Errorf("create job: %w", err)
	}
	defer func() {
		zero := int64(0)
		if err := pods.Delete(context.WithoutCancel(ctx), p.Name, metav1.DeleteOptions{GracePeriodSeconds: &zero}); err != nil && !apierrors.IsNotFound(err) {
			log.Printf("kube: removing job %s (%s): %v", p.Name, s.Label, err)
		}
	}()
	out := &tail{max: dbJobOutputMax}
	var mu sync.Mutex
	line := func(l string) {
		mu.Lock()
		out.Write([]byte(l + "\n"))
		mu.Unlock()
		if onLine != nil {
			onLine(l)
		}
	}
	end := b.cfg.Clock().Add(s.Timeout + helperReady)
	followed := make(chan struct{})
	started := false
	lctx, lcancel := context.WithCancel(context.WithoutCancel(ctx))
	defer lcancel()
	for {
		cur, err := pods.Get(ctx, p.Name, metav1.GetOptions{})
		if err != nil {
			if cerr := ctx.Err(); cerr != nil {
				return nil, cerr
			}
			return nil, fmt.Errorf("job %s: %w", p.Name, err)
		}
		if !started && (cur.Status.Phase == corev1.PodRunning || cur.Status.Phase == corev1.PodSucceeded || cur.Status.Phase == corev1.PodFailed) {
			started = true
			go func() {
				defer close(followed)
				b.followJobLog(lctx, p.Name, line)
			}()
		}
		if code, done := jobExit(cur); done {
			if started {
				select {
				case <-followed:
				case <-time.After(requestTimeout):
					lcancel()
					<-followed
				}
			}
			mu.Lock()
			res := &runtime.JobResult{ExitCode: code, Output: append([]byte(nil), out.buf...), Clipped: out.clipped}
			mu.Unlock()
			return res, nil
		}
		if !b.cfg.Clock().Before(end) {
			return nil, fmt.Errorf("job %s didn't end within %s", p.Name, s.Timeout)
		}
		if err := b.cfg.Sleep(ctx, b.cfg.Poll); err != nil {
			return nil, err
		}
	}
}

// requestTimeout bounds the end of a log follow once the pod ended.
const requestTimeout = 30 * time.Second

// jobExit is the job container's exit code once the pod ended (a deadline
// kill or an eviction without a terminated state reads 137).
func jobExit(p *corev1.Pod) (int, bool) {
	for _, cs := range p.Status.ContainerStatuses {
		if cs.Name == "job" && cs.State.Terminated != nil {
			return int(cs.State.Terminated.ExitCode), true
		}
	}
	if p.Status.Phase == corev1.PodFailed || p.Status.Phase == corev1.PodSucceeded {
		if p.Status.Phase == corev1.PodSucceeded {
			return 0, true
		}
		return 137, true
	}
	return 0, false
}

// followJobLog streams the job container's stdout (the protocol travels
// there only, runtime.StderrPrefix), one line at a time, each cut at
// runtime.MaxJobLine with its rest dropped, until it ends or ctx does.
// Stream needs the cluster's PodLogsQuerySplitStreams feature gate;
// without it the API returns both streams interleaved, and the
// helpers' own guard holds: every stderr line they print is prefixed "| "
// and clipped below MaxJobLine, protocol lines are one line each.
func (b *Backend) followJobLog(ctx context.Context, pod string, line func(string)) {
	stdout := corev1.LogStreamStdout
	rc, err := b.cfg.Client.CoreV1().Pods(b.cfg.Namespace).GetLogs(pod, &corev1.PodLogOptions{Container: "job", Follow: true, Stream: &stdout}).Stream(ctx)
	if err != nil {
		return
	}
	defer rc.Close()
	ls := &runtime.LineSplitter{Fn: line}
	_, _ = io.Copy(ls, rc)
	ls.Flush()
}

// VolumeRead reads files of an instance's PVC through a read-only volume
// helper (`hub volcopy read`); a missing file is absent from the map.
func (b *Backend) VolumeRead(ctx context.Context, instance, volume string, paths []string, max int64) (map[string]runtime.VolumeFile, error) {
	if err := b.gate(); err != nil {
		return nil, err
	}
	if !strings.HasPrefix(volume, instance+"--") {
		return nil, fmt.Errorf("volume %q isn't instance %s's claim", volume, instance)
	}
	for _, p := range paths {
		if !cleanAbs("/" + p) {
			return nil, fmt.Errorf("volume path %q is not clean", p)
		}
	}
	p := b.helperPod(HelperVolume, instance, volume, true, nil)
	stop, err := b.startHelper(ctx, p)
	if err != nil {
		return nil, err
	}
	defer stop()
	outb, errb := &limited{max: 2 * (int(max) + 1024) * (len(paths) + 1)}, &limited{max: 4 << 10}
	argv := append([]string{"/usr/local/bin/hub", "volcopy", "read", helperMount, strconv.FormatInt(max, 10)}, paths...)
	if err := b.cfg.Exec.Exec(ctx, b.cfg.Namespace, p.Name, "helper", argv, nil, outb, errb); err != nil {
		return nil, fmt.Errorf("reading volume %s: %w%s", volume, err, stderrTail(errb))
	}
	if outb.truncated {
		return nil, fmt.Errorf("reading volume %s: the answer is too large", volume)
	}
	return ParseVolumeRead(outb.buf.Bytes())
}

// ParseVolumeRead decodes `hub volcopy read`'s answer strictly.
func ParseVolumeRead(b []byte) (map[string]runtime.VolumeFile, error) {
	var doc struct {
		Files map[string]struct {
			Data string `json:"data"`
			UID  int    `json:"uid"`
			GID  int    `json:"gid"`
			Mode int64  `json:"mode"`
		} `json:"files"`
	}
	dec := json.NewDecoder(strings.NewReader(string(b)))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&doc); err != nil {
		return nil, fmt.Errorf("the volume helper's answer: %w", err)
	}
	if _, err := dec.Token(); err != io.EOF {
		return nil, errors.New("the volume helper's answer has trailing data")
	}
	out := map[string]runtime.VolumeFile{}
	for k, f := range doc.Files {
		d, err := base64.StdEncoding.DecodeString(f.Data)
		if err != nil || !cleanAbs("/"+k) {
			return nil, fmt.Errorf("the volume helper's answer: file %q", k)
		}
		out[k] = runtime.VolumeFile{Data: d, UID: f.UID, GID: f.GID, Mode: f.Mode}
	}
	return out, nil
}
