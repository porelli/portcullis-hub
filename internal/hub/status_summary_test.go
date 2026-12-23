package hub

import "testing"

// TestStatusSummaryRules: the rows' summary is the old UI's statusSummary
// (contract §11.7, §11.9 "Fine") exactly: by service, a service is
// fine when every one of its rows is (a job when done, anything else
// when running), and the jobs' word is failed, else missing, else done
// when all are done, else running, else pending.
func TestStatusSummaryRules(t *testing.T) {
	run := func(svc string) ContainerStatus {
		return ContainerStatus{Name: svc + "-1", Service: svc, State: "running"}
	}
	stopped := func(svc string) ContainerStatus {
		return ContainerStatus{Name: svc + "-2", Service: svc, State: "exited"}
	}
	job := func(svc, st string) ContainerStatus {
		return ContainerStatus{Name: svc + "-1", Service: svc, State: "exited", Job: true, JobState: st}
	}
	missing := func(svc string) ContainerStatus {
		return ContainerStatus{Service: svc, State: StateMissing, Status: "no container"}
	}
	for _, c := range []struct {
		name string
		rows []ContainerStatus
		want InstanceStatus
	}{
		{"no rows", nil, InstanceStatus{}},
		{"all running", []ContainerStatus{run("web"), run("db")}, InstanceStatus{Running: 2, Total: 2}},
		{"two containers, one stopped", []ContainerStatus{run("web"), stopped("web"), run("db")}, InstanceStatus{Running: 1, Total: 2}},
		{"a missing service counts", []ContainerStatus{run("web"), missing("db")}, InstanceStatus{Running: 1, Total: 2}},
		{"no service: keyed by name", []ContainerStatus{{Name: "a", State: "running"}, {Name: "b", State: "exited"}}, InstanceStatus{Running: 1, Total: 2}},
		{"done setup job", []ContainerStatus{run("web"), job("setup", jobDone)}, InstanceStatus{Running: 2, Total: 2, Job: "done"}},
		{"failed job", []ContainerStatus{run("web"), job("setup", jobFailed), job("migrate", StateMissing)}, InstanceStatus{Running: 1, Total: 3, Job: "failed"}},
		{"missing job", []ContainerStatus{run("web"), job("setup", jobDone), {Service: "migrate", State: StateMissing, Job: true, JobState: StateMissing}}, InstanceStatus{Running: 2, Total: 3, Job: "missing"}},
		{"running job", []ContainerStatus{run("web"), job("setup", jobRunning), job("migrate", jobDone)}, InstanceStatus{Running: 2, Total: 3, Job: "running"}},
		{"pending job", []ContainerStatus{run("web"), job("setup", jobPending)}, InstanceStatus{Running: 1, Total: 2, Job: "pending"}},
		{"a running job container isn't fine", []ContainerStatus{{Name: "s", Service: "setup", State: "running", Job: true, JobState: jobRunning}}, InstanceStatus{Running: 0, Total: 1, Job: "running"}},
		{"a job with an unknown state is pending", []ContainerStatus{job("setup", "")}, InstanceStatus{Running: 0, Total: 1, Job: "pending"}},
	} {
		if got := statusSummary(c.rows); got != c.want {
			t.Errorf("%s: %+v, want %+v", c.name, got, c.want)
		}
	}
}
