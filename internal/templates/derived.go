package templates

import (
	"fmt"
	"sort"
	"strconv"
	"strings"

	units "github.com/docker/go-units"
	"gopkg.in/yaml.v3"
)

// Derived volumes (contract §3 "derived_volumes", §11.5) and the memory
// a setup choice's profiles add (§13.18 "Memory hint"). The templates
// repo's tests/validate.py (check_derived_volumes) refuses the same
// things with the same messages.

// composeVolumeDecls is compose.yml's top-level volumes by key (nil
// entries for volumes declared as {} or null).
func composeVolumeDecls(compose []byte) (map[string]map[string]any, error) {
	var doc struct {
		Volumes map[string]any `yaml:"volumes"`
	}
	if err := yaml.Unmarshal(compose, &doc); err != nil {
		return nil, fmt.Errorf("compose.yml: %v", err)
	}
	out := make(map[string]map[string]any, len(doc.Volumes))
	for k, raw := range doc.Volumes {
		v, _ := raw.(map[string]any)
		out[k] = v
	}
	return out, nil
}

// validateDerivedVolumes checks derived_volumes: every entry is a
// top-level compose volume (templates have no external ones), listed once.
func validateDerivedVolumes(m *Manifest, compose []byte) error {
	if len(m.DerivedVolumes) == 0 {
		return nil
	}
	decls, err := composeVolumeDecls(compose)
	if err != nil {
		return err
	}
	seen := map[string]bool{}
	for _, v := range m.DerivedVolumes {
		_, ok := decls[v]
		switch {
		case !ok:
			return fmt.Errorf("derived_volumes: %s is not a volume of compose.yml", v)
		case seen[v]:
			return fmt.Errorf("derived_volumes: %s is listed twice", v)
		}
		seen[v] = true
	}
	return nil
}

// Derived reports whether volume key is one of the template's derived
// volumes (backups skip it; a restore leaves it empty). False for a nil
// template.
func (t *Template) Derived(key string) bool {
	if t == nil || key == "" {
		return false
	}
	for _, v := range t.Manifest.DerivedVolumes {
		if v == key {
			return true
		}
	}
	return false
}

// ProfileMemory is what one value of a setup choice with profiles adds
// (§13.18 "Memory hint"): the summed memory limits of the long-running
// services its profiles start (one-off jobs exit and aren't counted),
// those services sorted, and the ones without a fixed limit (none, or an
// interpolated one), which aren't counted either.
type ProfileMemory struct {
	Bytes     int64    `json:"bytes"`
	Services  []string `json:"services"`
	Unlimited []string `json:"unlimited,omitempty"`
}

// serviceMemLimit is a compose service's fixed mem_limit in bytes
// (templates may not use deploy:); ok is false without a limit or with
// one that isn't a literal.
func serviceMemLimit(s map[string]any) (int64, bool) {
	switch v := s["mem_limit"].(type) {
	case int:
		return int64(v), v > 0
	case int64:
		return v, v > 0
	case string:
		if strings.Contains(v, "$") {
			return 0, false
		}
		if n, err := strconv.ParseInt(v, 10, 64); err == nil {
			return n, n > 0
		}
		n, err := units.RAMInBytes(v)
		return n, err == nil && n > 0
	}
	return 0, false
}

// setProfileMemory fills ProfileMemory on every option with profiles:
// per value that starts at least one long-running service. Computed at
// discovery from compose.yml; never read from the manifest.
func setProfileMemory(m *Manifest, compose []byte, jobs map[string]bool) {
	if m.Settings == nil {
		return
	}
	svcs, err := composeServices(compose)
	if err != nil {
		return
	}
	profiled, err := ServiceProfiles(compose)
	if err != nil {
		return
	}
	for i := range m.Settings.Options {
		o := &m.Settings.Options[i]
		if len(o.Profiles) == 0 {
			continue
		}
		var out map[string]ProfileMemory
		for value, ps := range o.Profiles {
			want := map[string]bool{}
			for _, p := range ps {
				want[p] = true
			}
			var pm ProfileMemory
			for name, sps := range profiled {
				if jobs[name] || !anyIn(sps, want) {
					continue
				}
				if n, ok := serviceMemLimit(svcs[name]); ok {
					pm.Bytes += n
					pm.Services = append(pm.Services, name)
				} else {
					pm.Unlimited = append(pm.Unlimited, name)
				}
			}
			if len(pm.Services) == 0 && len(pm.Unlimited) == 0 {
				continue
			}
			sort.Strings(pm.Services)
			sort.Strings(pm.Unlimited)
			if out == nil {
				out = map[string]ProfileMemory{}
			}
			out[value] = pm
		}
		o.ProfileMemory = out
	}
}

func anyIn(list []string, set map[string]bool) bool {
	for _, x := range list {
		if set[x] {
			return true
		}
	}
	return false
}
