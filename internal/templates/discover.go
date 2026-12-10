package templates

import (
	"fmt"
	"log"
	"os"
	"path/filepath"
	"sort"

	"gopkg.in/yaml.v3"

	"github.com/portcullis/hub/internal/notes"
)

// Discover loads every valid template directly under dir. Invalid templates
// are logged and skipped. {{DOMAIN}} in app URLs is replaced by domain.
// kinds is the Hub's settings type registry (settings.Registry); nil is
// allowed only in test binaries (otherwise every template with settings
// is refused, ErrNoKinds).
func Discover(dir, source, domain string, kinds Kinds) []Template {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil
	}
	var out []Template
	shotBudget := maxSourceScreenshotBytes
	for _, e := range entries {
		// A symlinked template directory is refused, never followed.
		if e.Type()&os.ModeSymlink != 0 {
			log.Printf("Skipping template %s: %s is a symlink", e.Name(), e.Name())
			continue
		}
		if !e.IsDir() {
			continue
		}
		if _, err := os.Stat(filepath.Join(dir, e.Name(), "manifest.yaml")); err != nil {
			continue
		}
		t, err := Load(dir, e.Name(), source, domain, kinds)
		if err != nil {
			log.Printf("Skipping template %s: %v", e.Name(), err)
			continue
		}
		// The source's screenshot budget (contract §3), in directory order.
		if n := t.screenshotBytes(); n > shotBudget {
			log.Printf("Template %s: screenshots dropped: the source's %d MiB budget is spent", e.Name(), maxSourceScreenshotBytes>>20)
			t.dropScreenshots()
		} else {
			shotBudget -= n
		}
		out = append(out, t)
	}
	return out
}

// Load reads and validates the template in dir/name, as Discover does,
// and returns its catalog entry or why it is refused.
func Load(dir, name, source, domain string, kinds Kinds) (Template, error) {
	p := filepath.Join(dir, name)
	// Nothing is read through a symlink (contract §3 "No symlinks"): the
	// directory, the manifest and the compose file are the source's own.
	if fi, err := os.Lstat(p); err != nil {
		return Template{}, err
	} else if fi.Mode()&os.ModeSymlink != 0 {
		return Template{}, fmt.Errorf("%s is a symlink", name)
	}
	for _, f := range []string{"manifest.yaml", "compose.yml"} {
		if fi, err := os.Lstat(filepath.Join(p, f)); err == nil && fi.Mode()&os.ModeSymlink != 0 {
			return Template{}, fmt.Errorf("%s is a symlink", f)
		}
	}
	data, err := os.ReadFile(filepath.Join(p, "manifest.yaml"))
	if err != nil {
		return Template{}, err
	}
	compose, err := os.ReadFile(filepath.Join(p, "compose.yml"))
	if err != nil {
		compose = nil
	}
	return build(name, source, p, data, compose, domain, kinds)
}

// build validates a template from its manifest and compose file (nil =
// missing) and returns its catalog entry (the default instance's view).
func build(id, source, path string, data, compose []byte, domain string, kinds Kinds) (Template, error) {
	if !IDRe.MatchString(id) {
		return Template{}, fmt.Errorf("directory name must match %s", IDRe)
	}
	if err := CheckIDShape(id); err != nil {
		return Template{}, fmt.Errorf("directory name: %w", err)
	}
	if err := SingleDocument(data, "manifest.yaml"); err != nil {
		return Template{}, err
	}
	var mnode yaml.Node
	if err := yaml.Unmarshal(data, &mnode); err != nil {
		return Template{}, fmt.Errorf("bad manifest: %v", err)
	}
	if err := CheckTags(&mnode); err != nil {
		return Template{}, fmt.Errorf("manifest.yaml: %w", err)
	}
	if err := validateMailSenderNode(&mnode); err != nil {
		return Template{}, err
	}
	var m Manifest
	if err := yaml.Unmarshal(data, &m); err != nil {
		return Template{}, fmt.Errorf("bad manifest: %v", err)
	}
	if err := ValidateManifest(&m); err != nil {
		return Template{}, err
	}
	// The notes are rendered here, once (ValidateManifest bounded them).
	r := notes.Render(m.Auth.Notes)
	m.Auth.NotesHTML, m.Auth.NoteText, m.Auth.NoteHTML = r.HTML, r.FirstText, r.FirstHTML
	m.LongDescriptionHTML = notes.Render(m.LongDescription).HTML
	if compose == nil {
		return Template{}, fmt.Errorf("no compose.yml")
	}
	// Before any parse: every check reads the first document only.
	if err := SingleDocument(compose, "compose.yml"); err != nil {
		return Template{}, err
	}
	routes, err := ParseRoutes(compose)
	if err != nil {
		// A control router whose rule isn't Host() or Host() &&
		// PathPrefix() is refused as such first (templates' validate.py
		// order: a PathPrefix-only control router).
		if cerr := vpnControlRulesPrecheck(&m, compose); cerr != nil {
			return Template{}, cerr
		}
		return Template{}, err
	}
	// A mail template's first refusal is always a mail one (contract
	// §3.5): before the generic rules, which would word some of the same
	// defects otherwise (person_secret, core volume names).
	if m.Mail != nil {
		if err := ValidateMail(&Template{ID: id, TemplateID: id, Path: path, Manifest: m}, compose, routes); err != nil {
			return Template{}, err
		}
	}
	// Only method custom may have no HTTP router (§3, F48): a gateway
	// method with none would protect nothing.
	if len(routes.Info) == 0 && m.Auth.Method != "custom" {
		return Template{}, fmt.Errorf("auth.method %s needs at least one HTTP router (only custom templates may have none)", m.Auth.Method)
	}
	m.routerless = routerlessOf(m.Auth.Method, routes)
	public, err := PlanPublic(&m, routes)
	if err != nil {
		return Template{}, err
	}
	if err := checkCoreRefs(compose, routes.HostVars); err != nil {
		return Template{}, err
	}

	if err := ValidateDatabases(&m, compose); err != nil {
		return Template{}, err
	}
	if err := ValidateUpdates(&m, compose); err != nil {
		return Template{}, err
	}
	if err := checkVolumeNames(compose, id, m.Multi()); err != nil {
		return Template{}, err
	}
	if err := checkInstanceRules(&m, routes); err != nil {
		return Template{}, err
	}
	services := Services(compose)
	if c := CoreContainerClash(id, services); c != "" {
		return Template{}, fmt.Errorf("its container %s would be a core service's container name", c)
	}
	raw := m
	t := Template{
		ID:           id,
		TemplateID:   id,
		Source:       source,
		Manifest:     m,
		Path:         path,
		Subdomains:   routes.Subdomains,
		Public:       public,
		HostRouters:  routes.HostRouters,
		HostVars:     routes.HostVars,
		HostForm:     routes.Form,
		Volumes:      ComposeVolumes(compose),
		NamedVolumes: declaredVolumeNames(compose),
		Services:     services,
		Names:        routes.Names,
		MailProvider: m.Mail != nil,
		raw:          &raw,
	}
	// The logo and screenshots, read and checked once (contract §3).
	if err := loadCatalog(&t); err != nil {
		return Template{}, err
	}
	t.PrimaryOnlyReasons = catalogPrimaryOnly(compose, t.Manifest)
	if err := ValidateSettingsSpec(&t, compose, routes, kinds); err != nil {
		return Template{}, err
	}
	if err := validateSetup(&t.Manifest, compose, routes); err != nil {
		return Template{}, err
	}
	if err := validateDerivedVolumes(&t.Manifest, compose); err != nil {
		return Template{}, err
	}
	if err := ValidateAI(&t, compose, routes); err != nil {
		return Template{}, err
	}
	if err := ValidateVPN(&t, compose, routes); err != nil {
		return Template{}, err
	}
	// After the VPN and mail rules (their own texts first): every
	// template's relative binds stay inside its own files.
	if err := CheckRelativeBinds(path, id, compose); err != nil {
		return Template{}, err
	}
	if t.GIDRefs, err = GIDRefs(&t.Manifest, compose); err != nil {
		return Template{}, err
	}
	if t.GIDEnvLeaks, err = GIDEnvLeaks(&t.Manifest, compose); err != nil {
		return Template{}, err
	}
	t.Jobs = JobServices(&t.Manifest, compose)
	setProfileMemory(&t.Manifest, compose, t.Jobs)
	if t.ProfiledServices, err = ServiceProfiles(compose); err != nil {
		return Template{}, err
	}
	t.UsesLocalNetworks = ReferencesLocalNetworks(compose)
	if t.ComposeVars = ComposeVars(compose); t.ComposeVars.Err != "" {
		return Template{}, fmt.Errorf("%s", t.ComposeVars.Err)
	}
	// The catalog entry shows the default instance.
	return t.Instance(t.ID, nil, domain)
}

// Sort orders templates by category, then name (the catalog order).
func Sort(ts []Template) {
	sort.SliceStable(ts, func(i, j int) bool {
		if ts[i].Manifest.Category != ts[j].Manifest.Category {
			return ts[i].Manifest.Category < ts[j].Manifest.Category
		}
		return ts[i].Manifest.Name < ts[j].Manifest.Name
	})
}

// ComposePath is the template's base compose file.
func (t *Template) ComposePath() string { return filepath.Join(t.Path, "compose.yml") }

// ReadCompose returns the template's compose.yml (nil if unreadable).
func (t *Template) ReadCompose() []byte {
	data, err := os.ReadFile(t.ComposePath())
	if err != nil {
		return nil
	}
	return data
}
