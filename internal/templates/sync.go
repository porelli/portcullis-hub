package templates

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"github.com/portcullis/hub/internal/fsutil"
)

// SyncFiles publishes a template's support files (config templates,
// entrypoint scripts) to <root>/<id>/ so that relative bind mounts like
// ./templates/<id>/setup.sh resolve on the HOST: compose runs with
// --project-directory = the core checkout on the host, while the template
// itself lives in the Hub's data volume, which the host daemon can't address
// by path. Core mounts ./templates read-write at <root> for this.
//
// The copy is staged next to the target and swapped in by rename, so a
// running container never sees a half-written directory. Symlinks and
// special files are skipped (never followed); a symlink that resolves
// outside the template refuses the copy; .git is skipped.
//
// All instances of a template share this copy (contract §3): it lives
// under the template id.
func SyncFiles(t *Template, root string) error {
	id := t.TemplateID
	if id == "" {
		id = t.ID
	}
	if !ValidID(id) {
		return os.ErrInvalid
	}
	if err := fsutil.MkdirAll(root, 0755); err != nil {
		return err
	}
	dest := filepath.Join(root, id)
	stage, err := fsutil.MkdirTemp(root, "."+id+".stage-*")
	if err != nil {
		return err
	}
	defer fsutil.RemoveAll(stage)
	if err := fsutil.Chmod(stage, 0755); err != nil {
		return err
	}
	base := realPath(t.Path)
	err = filepath.WalkDir(t.Path, func(path string, d os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(t.Path, path)
		if rel == "." {
			return nil
		}
		if d.Name() == ".git" {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		target := filepath.Join(stage, rel)
		switch {
		case d.IsDir():
			// Chmod too: MkdirAll's mode is masked by the umask.
			if err := fsutil.MkdirAll(target, 0755); err != nil {
				return err
			}
			return fsutil.Chmod(target, 0755)
		case d.Type().IsRegular():
			info, err := d.Info()
			if err != nil {
				return err
			}
			if err := fsutil.CopyFile(path, target); err != nil {
				return err
			}
			return fsutil.Chmod(target, publishedMode(info.Mode()))
		case d.Type()&os.ModeSymlink != 0:
			// Never copied or followed; one that resolves outside the
			// template (a chain or a dangling target included) refuses the
			// copy, so nothing outside can ever be published as its file.
			if r := realPath(path); r != base && !strings.HasPrefix(r, base+string(filepath.Separator)) {
				return fmt.Errorf("template %s: %s is a symlink that points outside the template", id, filepath.ToSlash(rel))
			}
			return nil
		default:
			return nil
		}
	})
	if err != nil {
		return err
	}
	old := dest + ".old"
	fsutil.RemoveAll(old)
	if _, err := os.Stat(dest); err == nil {
		if err := fsutil.Rename(dest, old); err != nil {
			return err
		}
	}
	if err := fsutil.Rename(stage, dest); err != nil {
		fsutil.Rename(old, dest) // best-effort rollback
		return err
	}
	return fsutil.RemoveAll(old)
}

// publishedMode is a copied file's mode, as a git checkout has it: 0755
// if any execute bit is set, else 0644. Never the source's own bits: a
// kept version's files are 0600 in the data directory (the data dir
// check, G74), and the apps' containers read the copy without
// CAP_DAC_OVERRIDE.
func publishedMode(m os.FileMode) os.FileMode {
	if m.Perm()&0o111 != 0 {
		return 0o755
	}
	return 0o644
}

// SyncFilesIfChanged is SyncFiles for a dest sibling instances may be
// running from: it leaves dest alone only if the template's tree hash
// equals published (the hash the caller recorded, outside dest, when it
// last published this template) and dest still holds exactly that: a
// real directory (not a symlink) with no symlinks, special files or .git
// entries, and the same tree hash. dest is writable by others, so nothing
// in it is trusted on its own. Returns the hash to record.
func SyncFilesIfChanged(t *Template, root, published string) (string, error) {
	src, err := treeHash(t.Path)
	if err != nil {
		return "", err
	}
	id := t.TemplateID
	if id == "" {
		id = t.ID
	}
	if published != "" && src == published && ValidID(id) {
		dest := filepath.Join(root, id)
		if plainTree(dest) {
			if cur, err := hashTree(dest, actual); err == nil && cur == src {
				return src, nil
			}
		}
	}
	if err := SyncFiles(t, root); err != nil {
		return "", err
	}
	return src, nil
}

// plainTree reports whether dir is a real directory holding only
// directories and regular files, none named .git.
func plainTree(dir string) bool {
	fi, err := os.Lstat(dir)
	if err != nil || !fi.IsDir() {
		return false
	}
	ok := true
	err = filepath.WalkDir(dir, func(path string, d os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if path != dir && d.Name() == ".git" {
			ok = false
			return filepath.SkipAll
		}
		if !d.IsDir() && !d.Type().IsRegular() {
			ok = false
			return filepath.SkipAll
		}
		return nil
	})
	return ok && err == nil
}

// treeHash hashes what SyncFiles copies of dir: every directory and
// regular file (relative path, the mode mode gives it, files also their
// content) in walk order, .git, symlinks and special files skipped.
func treeHash(dir string) (string, error) { return hashTree(dir, published) }

// published is the mode a source entry gets in the copy (directories
// 0755, files publishedMode); actual is an entry's own mode, for the copy
// itself: a published file or directory whose bits drifted no longer
// hashes like its source, so it is copied again.
func published(m os.FileMode) os.FileMode {
	if m.IsDir() {
		return 0o755
	}
	return publishedMode(m)
}

func actual(m os.FileMode) os.FileMode { return m.Perm() }

func hashTree(dir string, mode func(os.FileMode) os.FileMode) (string, error) {
	h := sha256.New()
	err := filepath.WalkDir(dir, func(path string, d os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(dir, path)
		if rel == "." {
			return nil
		}
		if d.Name() == ".git" {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return err
		}
		switch {
		case d.IsDir():
			fmt.Fprintf(h, "d %q %o\n", filepath.ToSlash(rel), mode(info.Mode()))
		case d.Type().IsRegular():
			fmt.Fprintf(h, "f %q %o %d\n", filepath.ToSlash(rel), mode(info.Mode()), info.Size())
			f, err := os.Open(path)
			if err != nil {
				return err
			}
			defer f.Close()
			if _, err := io.Copy(h, f); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

// SourceHash is the hash of t's source tree (treeHash of t.Path): the
// Hub's shared-folder plan hash binds it, so a source sync between a
// preview and its apply is a "setup changed" refusal (T8 M1).
func SourceHash(t *Template) (string, error) { return treeHash(t.Path) }

// TreeHash is the content hash of a template directory (its files, names
// and modes): an app update's plan hash names the target with it.
func TreeHash(dir string) (string, error) { return treeHash(dir) }
