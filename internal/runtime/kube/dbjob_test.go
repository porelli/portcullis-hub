package kube

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	k8sruntime "k8s.io/apimachinery/pkg/runtime"
	k8stesting "k8s.io/client-go/testing"

	"github.com/portcullis/hub/internal/runtime"
)

// Database upgrade jobs on Kubernetes (dbjob.go, plan 4 part C): the
// pod's isolation, the refusals before anything is created, the exit code
// and the deletion; VolumeRead through `hub volcopy read`.

func dbSpec() runtime.JobSpec {
	return runtime.JobSpec{Image: "ghcr.io/porelli/portcullis-pg-upgrade:17-to-18@sha256:" + strings.Repeat("1", 64),
		Cmd: []string{"upgrade"}, User: "70:70", Env: []string{"PCU_FROM=17", "PCU_TO=18"},
		Volume: runtime.VolumeMount{Name: "vik--vik-db-data", Target: "/var/lib/postgresql"},
		Tmpfs:  map[string]int64{"/tmp": 512 << 20, "/var/run/postgresql": 16 << 20}, Label: "dbupgrade:vik",
		Pids: 512, Memory: 3 << 30, Timeout: 12 * time.Hour}
}

func TestDBJobPodShape(t *testing.T) {
	b := &Backend{cfg: Config{Namespace: ns}}
	p, err := b.dbJobPod(dbSpec())
	if err != nil {
		t.Fatal(err)
	}
	sp, c := p.Spec, p.Spec.Containers[0]
	sc := c.SecurityContext
	switch {
	case !strings.HasPrefix(p.Name, "vik--dbjob-") || p.Labels[LabelInstance] != "vik" || p.Labels[LabelDBJob] != "true" || p.Labels[LabelOwner] != OwnerHub:
		t.Fatalf("meta %+v", p.ObjectMeta)
	case len(p.Labels) != 3:
		t.Fatalf("a network or other label: %v", p.Labels)
	case *sp.AutomountServiceAccountToken || *sp.EnableServiceLinks || sp.RestartPolicy != corev1.RestartPolicyNever || *sp.ActiveDeadlineSeconds != int64(12*3600):
		t.Fatal("token, links, restarts or deadline")
	case *sc.RunAsUser != 70 || *sc.RunAsGroup != 70 || !*sc.RunAsNonRoot || *sc.AllowPrivilegeEscalation || !*sc.ReadOnlyRootFilesystem ||
		len(sc.Capabilities.Drop) != 1 || sc.Capabilities.Drop[0] != "ALL" || len(sc.Capabilities.Add) != 0:
		t.Fatalf("security context %+v", sc)
	case sp.PriorityClassName != "portcullis-low" || sp.HostNetwork || sp.NodeName != "":
		t.Fatal("class, host network or node")
	case c.Image != dbSpec().Image || c.Args[0] != "upgrade" || c.Resources.Limits.Memory().Value() != 3<<30:
		t.Fatalf("container %+v", c)
	}
	claims, mem := 0, 0
	for _, v := range sp.Volumes {
		switch {
		case v.PersistentVolumeClaim != nil:
			claims++
			if v.PersistentVolumeClaim.ClaimName != "vik--vik-db-data" || v.PersistentVolumeClaim.ReadOnly {
				t.Fatalf("claim %+v", v.PersistentVolumeClaim)
			}
		case v.EmptyDir != nil && v.EmptyDir.Medium == corev1.StorageMediumMemory:
			mem++
		default:
			t.Fatalf("volume %+v", v)
		}
	}
	if claims != 1 || mem != 2 {
		t.Fatalf("%d claims, %d tmpfs", claims, mem)
	}
	for name, mut := range map[string]func(*runtime.JobSpec){
		"root":             func(s *runtime.JobSpec) { s.User = "0:0" },
		"a name":           func(s *runtime.JobSpec) { s.User = "postgres" },
		"a tag":            func(s *runtime.JobSpec) { s.Image = "ghcr.io/porelli/portcullis-pg-upgrade:17-to-18" },
		"another claim":    func(s *runtime.JobSpec) { s.Volume.Name = "other--data" },
		"a bare claim":     func(s *runtime.JobSpec) { s.Volume.Name = "vik" },
		"a relative mount": func(s *runtime.JobSpec) { s.Volume.Target = "var/lib" },
		"a label":          func(s *runtime.JobSpec) { s.Label = "helper:vik" },
		"no memory":        func(s *runtime.JobSpec) { s.Memory = 0 },
		"no timeout":       func(s *runtime.JobSpec) { s.Timeout = 0 },
		"a tmpfs on data":  func(s *runtime.JobSpec) { s.Tmpfs = map[string]int64{"/var/lib/postgresql": 1} },
		"a bad env":        func(s *runtime.JobSpec) { s.Env = []string{"=x"} },
	} {
		s := dbSpec()
		mut(&s)
		if _, err := b.dbJobPod(s); err == nil {
			t.Errorf("%s: admitted", name)
		}
	}
}

func TestRunJobExitAndCleanup(t *testing.T) {
	for _, want := range []int{0, 3} {
		c := newCluster(t)
		c.typed.PrependReactor("create", "pods", func(a k8stesting.Action) (bool, k8sruntime.Object, error) {
			p := a.(k8stesting.CreateAction).GetObject().(*corev1.Pod).DeepCopy()
			p.Status.Phase = corev1.PodFailed
			if want == 0 {
				p.Status.Phase = corev1.PodSucceeded
			}
			p.Status.ContainerStatuses = []corev1.ContainerStatus{{Name: "job", State: corev1.ContainerState{Terminated: &corev1.ContainerStateTerminated{ExitCode: int32(want)}}}}
			c.typed.Tracker().Create(a.GetResource(), p, ns)
			return true, p, nil
		})
		b := c.backend(t)
		var lines []string
		res, err := b.RunJob(context.Background(), dbSpec(), func(l string) { lines = append(lines, l) })
		if err != nil || res.ExitCode != want {
			t.Fatalf("exit %d: %+v %v", want, res, err)
		}
		if len(lines) == 0 || !strings.Contains(string(res.Output), lines[0]) {
			t.Fatalf("the log isn't followed: %q %q", lines, res.Output)
		}
		if l, _ := c.typed.CoreV1().Pods(ns).List(context.Background(), metav1.ListOptions{}); len(l.Items) != 0 {
			t.Fatalf("the job pod stayed: %d", len(l.Items))
		}
	}
	// A refused spec creates nothing.
	c := newCluster(t)
	b := c.backend(t)
	s := dbSpec()
	s.User = "0:0"
	if _, err := b.RunJob(context.Background(), s, nil); err == nil {
		t.Fatal("root ran")
	}
	if acts := c.typed.Actions(); len(acts) != 0 {
		t.Fatalf("a refused job reached the API: %v", acts)
	}
}

func TestRunJobTimeout(t *testing.T) {
	c := helperCluster(t, "") // running, never ends
	b := c.backend(t)
	s := dbSpec()
	s.Timeout = time.Minute
	if _, err := b.RunJob(context.Background(), s, nil); err == nil || !strings.Contains(err.Error(), "didn't end within") {
		t.Fatalf("a job past its timeout: %v", err)
	}
	if l, _ := c.typed.CoreV1().Pods(ns).List(context.Background(), metav1.ListOptions{}); len(l.Items) != 0 {
		t.Fatal("the job pod stayed after the timeout")
	}
}

func TestVolumeReadThroughHelper(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "PG_VERSION"), []byte("17\n"), 0600); err != nil {
		t.Fatal(err)
	}
	c := helperCluster(t, dir)
	b := c.backend(t)
	ex := &volExecer{dir: dir}
	b.cfg.Exec = ex
	got, err := b.VolumeRead(context.Background(), "vik", "vik--vik-db-data", []string{"PG_VERSION", "18/docker/PG_VERSION"}, 4096)
	if err != nil {
		t.Fatal(err)
	}
	if f, ok := got["PG_VERSION"]; !ok || string(f.Data) != "17\n" || f.Mode != 0600 || len(got) != 1 {
		t.Fatalf("read %+v", got)
	}
	if last := ex.calls[len(ex.calls)-1]; strings.Join(last[:5], " ") != "/usr/local/bin/hub volcopy read /vol 4096" {
		t.Fatalf("exec %v", last)
	}
	for _, p := range helperPods(c) {
		t.Fatalf("the helper stayed: %s", p.Name)
	}
	if _, err := b.VolumeRead(context.Background(), "vik", "other--data", []string{"PG_VERSION"}, 4096); err == nil {
		t.Fatal("another instance's claim was read")
	}
	if _, err := b.VolumeRead(context.Background(), "vik", "vik--vik-db-data", []string{"../x"}, 4096); err == nil {
		t.Fatal("an unclean path was read")
	}
	for _, bad := range []string{`{"files":{"x":{"data":"!!","uid":0,"gid":0,"mode":0}}}`, `{"files":{},"more":1}`, `{"files":{}} {}`, `{"files":{"../x":{"data":"","uid":0,"gid":0,"mode":0}}}`} {
		if _, err := ParseVolumeRead([]byte(bad)); err == nil {
			t.Errorf("%s parsed", bad)
		}
	}
}
