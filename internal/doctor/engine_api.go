package doctor

import (
	"golang.org/x/mod/semver"
)

// KindEngineAPIOld (contract §14.5): a Docker engine — the primary's or a
// worker server's — below Engine API 1.44 (Docker Engine 25). Compose
// refuses healthcheck start_interval there, so the Hub resets it in every
// instance's override (§11.10) and the instances' checks run at the
// slower 15 s cadence; core's own ./portcullis refuses such an engine.
// Explain-only, a warning. Rootless Podman isn't judged (its compat API
// always reports 1.41; the reset is its normal case).
const KindEngineAPIOld = "engine_api_old"

// MinStartIntervalAPI is the Engine API version that takes start_interval.
const MinStartIntervalAPI = "1.44"

func init() { Register(engineAPICheck{}) }

type engineAPICheck struct{}

func (engineAPICheck) Kind() string { return KindEngineAPIOld }

// apiBelow: api is a valid Engine API version below MinStartIntervalAPI
// (unknown: false).
func apiBelow(api string) bool {
	return semver.IsValid("v"+api) && semver.Compare("v"+api, "v"+MinStartIntervalAPI) < 0
}

func (engineAPICheck) Run(in *Inputs) []Finding {
	var out []Finding
	add := func(where, subject, api string, instances []string) {
		out = append(out, Finding{
			FP: Fingerprint(KindEngineAPIOld, subject), Kind: KindEngineAPIOld, Severity: Warning,
			Title: "The Docker engine on " + where + " is older than Docker Engine 25 (API " + clipText(api) + ").",
			Why: "Healthchecks with a start interval need Engine API " + MinStartIntervalAPI + ": the Hub leaves it out of every instance there, so " +
				"apps are checked every 15 s and can take up to 15 s longer to be reachable after a start. Core's ./portcullis refuses this engine.",
			Class:     FixExplain,
			Instances: instances,
			Steps: []string{
				"Upgrade Docker on " + where + " to Docker Engine 25 or later (docs.docker.com/engine/install).",
				"Then restart its instances (or run ./portcullis up on the primary, ./portcullis worker upgrade on a worker).",
			},
			Inputs: Digest([]any{subject, api}),
		})
	}
	if e := in.Engine; e != nil && e.Runtime == "docker" && apiBelow(e.APIVersion) {
		add("the primary", "primary", e.APIVersion, nil)
	}
	if s := in.Servers; s != nil {
		for _, sv := range s.Servers {
			if !sv.Info || sv.State == "revoked" || sv.Runtime != "docker" || !apiBelow(sv.EngineAPI) {
				continue
			}
			add("server "+serverLabel(sv), sv.ID, sv.EngineAPI, append([]string(nil), sv.Instances...))
		}
	}
	return out
}
