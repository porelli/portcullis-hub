package doctor

import "slices"

// Fix specs (contract §14.6): a one-click finding describes each fix it
// offers, so a page draws its button and its form from the report alone.
// The words are the old page's (web/doctor.js FIX_LABEL / FIX_PARAMS).

// FixSpec is one fix a finding offers: its kind (the "fix" param of
// preview and apply), its button label and the parameters it takes (the
// Hub refuses others).
type FixSpec struct {
	Kind   string     `json:"kind"`
	Label  string     `json:"label"`
	Params []FixParam `json:"params,omitempty"`
}

// FixParam is one parameter a fix takes. Hint: words beside the input
// (the Hub fills rebind_port's from the port's server). Choices: the
// values to pick from, when known.
type FixParam struct {
	Name        string   `json:"name"`
	Label       string   `json:"label"`
	Placeholder string   `json:"placeholder,omitempty"`
	Hint        string   `json:"hint,omitempty"`
	Choices     []string `json:"choices,omitempty"`
	Optional    bool     `json:"optional,omitempty"`
}

// fixLabelUnknown is a fix kind's label when the table doesn't name it.
const fixLabelUnknown = "Fix…"

var fixSpecs = map[string]FixSpec{
	FixRebindPort: {Label: "Rebind…", Params: []FixParam{
		{Name: "address", Label: "LAN address to bind to", Placeholder: "192.168.1.10"},
	}},
	FixManageAsFolder: {Label: "Manage as shared folder…", Params: []FixParam{
		{Name: "name", Label: "Folder name (optional)", Placeholder: "Family media", Optional: true},
		{Name: "id", Label: "Folder id (optional)", Placeholder: "family-media", Optional: true},
	}},
	FixReapplyFolder:   {Label: "Apply again…"},
	FixUndoFolder:      {Label: "Undo last fix…"},
	FixRevokeLeaver:    {Label: "Revoke the password…"},
	FixPersonTreeOwner: {Label: "Fix the owner…"},
}

// fixSpecOf is kind's spec, a copy (the Hub edits a finding's hints).
func fixSpecOf(kind string) FixSpec {
	s, ok := fixSpecs[kind]
	if !ok {
		return FixSpec{Kind: kind, Label: fixLabelUnknown}
	}
	s.Kind = kind
	if s.Params != nil {
		s.Params = slices.Clone(s.Params)
		for i := range s.Params {
			s.Params[i].Choices = slices.Clone(s.Params[i].Choices)
		}
	}
	return s
}

// finishFixes sets f.Fixes: one spec per fix_kind and more_fix_kinds, in
// that order, for a one-click finding only.
func finishFixes(f *Finding) {
	f.Fixes = nil
	if f.Class != FixOneClick {
		return
	}
	for _, k := range append([]string{f.FixKind}, f.MoreFixes...) {
		if k != "" {
			f.Fixes = append(f.Fixes, fixSpecOf(k))
		}
	}
}
