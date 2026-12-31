package host

import (
	"bufio"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"golang.org/x/sys/unix"
)

// The disable's leftover removal (§21.15 step 4 on a Kubernetes node):
// HostCareDir and hostcare's state dir removed through directory
// descriptors (openat O_DIRECTORY|O_NOFOLLOW, unlinkat): no symlink is
// followed and no other filesystem is crossed. A mount at or under either
// (the mount table) refuses the removal; a symlinked one has only the link
// unlinked.

// mountsUnder lists the mount points at or under full (an unreadable mount
// table is an error: fail closed).
func mountsUnder(mountinfo, full string) ([]string, error) {
	f, err := os.Open(mountinfo)
	if err != nil {
		return nil, fmt.Errorf("the mount table %s is unreadable: nothing was removed", mountinfo)
	}
	defer f.Close()
	var hits []string
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 64<<10), 1<<20)
	for sc.Scan() {
		fields := strings.Fields(sc.Text())
		if len(fields) < 5 {
			continue
		}
		mp := unescapeMount(fields[4])
		if mp == full || strings.HasPrefix(mp, full+"/") {
			hits = append(hits, mp)
		}
	}
	if err := sc.Err(); err != nil {
		return nil, fmt.Errorf("the mount table %s is unreadable: nothing was removed", mountinfo)
	}
	return hits, nil
}

// unescapeMount undoes mountinfo's octal escapes (\040 for a space, …).
func unescapeMount(s string) string {
	if !strings.Contains(s, `\`) {
		return s
	}
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		if s[i] == '\\' && i+4 <= len(s) {
			if v, err := strconv.ParseUint(s[i+1:i+4], 8, 8); err == nil {
				b.WriteByte(byte(v))
				i += 3
				continue
			}
		}
		b.WriteByte(s[i])
	}
	return b.String()
}

// removeLeftover removes path (a host path) when it is there: refused
// with a mount at or under it, a symlink only unlinked (said), else the
// tree through directory descriptors.
func (a *Agent) removeLeftover(path string, say func(string)) error {
	full := a.fs.p(path)
	fi, err := os.Lstat(full)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("%s: %w", path, unwrapPath(err))
	}
	if fi.Mode()&os.ModeSymlink != 0 {
		if err := os.Remove(full); err != nil {
			return fmt.Errorf("removing %s: %w", path, unwrapPath(err))
		}
		say(path + " is a symlink: only the link was removed")
		return nil
	}
	// R18 M2: the mount table names resolved paths: resolve the parents
	// (path itself is no symlink, checked above).
	rp, err := filepath.EvalSymlinks(filepath.Dir(full))
	if err != nil {
		return fmt.Errorf("%s: its parent doesn't resolve: %w", path, unwrapPath(err))
	}
	resolved := filepath.Join(rp, filepath.Base(full))
	mi := a.cfg.HostCare.Mountinfo
	mps, err := mountsUnder(mi, resolved)
	if err != nil {
		return err
	}
	if len(mps) > 0 {
		return fmt.Errorf("%s has a mount at or under it (%s): it wasn't removed", path, strings.Join(mps, ", "))
	}
	if !fi.IsDir() {
		if err := os.Remove(resolved); err != nil {
			return fmt.Errorf("removing %s: %w", path, unwrapPath(err))
		}
		return nil
	}
	if err := removeTree(resolved, mi); err != nil {
		return fmt.Errorf("removing %s: %w", path, err)
	}
	return nil
}

// removeTree removes the directory full (parents resolved) and everything
// in it through directory descriptors, never following a symlink, leaving
// its filesystem or descending into a mount point (mountinfo re-read for
// each directory: a bind mount from the same filesystem too).
func removeTree(full, mountinfo string) error {
	pfd, err := unix.Open(filepath.Dir(full), unix.O_RDONLY|unix.O_DIRECTORY|unix.O_CLOEXEC, 0)
	if err != nil {
		return err
	}
	defer unix.Close(pfd)
	base := filepath.Base(full)
	fd, err := unix.Openat(pfd, base, unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if err != nil {
		return err
	}
	var st unix.Stat_t
	if err := unix.Fstat(fd, &st); err != nil {
		unix.Close(fd)
		return err
	}
	if err := removeChildren(fd, uint64(st.Dev), full, mountinfo); err != nil { // Dev's type differs by OS
		return err
	}
	return unix.Unlinkat(pfd, base, unix.AT_REMOVEDIR)
}

// removeChildren empties the directory fd at dir (closed here).
func removeChildren(fd int, dev uint64, dir, mountinfo string) error {
	d := os.NewFile(uintptr(fd), "")
	defer d.Close()
	names, err := d.Readdirnames(-1)
	if err != nil {
		return err
	}
	for _, n := range names {
		var st unix.Stat_t
		if err := unix.Fstatat(fd, n, &st, unix.AT_SYMLINK_NOFOLLOW); err != nil {
			if errors.Is(err, unix.ENOENT) {
				continue
			}
			return err
		}
		if st.Mode&unix.S_IFMT != unix.S_IFDIR {
			if err := unix.Unlinkat(fd, n, 0); err != nil && !errors.Is(err, unix.ENOENT) {
				return err
			}
			continue
		}
		if uint64(st.Dev) != dev {
			return fmt.Errorf("%s is on another filesystem: not crossed", n)
		}
		child := dir + "/" + n
		mps, err := mountsUnder(mountinfo, child)
		if err != nil {
			return err
		}
		if len(mps) > 0 {
			return fmt.Errorf("%s has a mount at or under it: not descended", child)
		}
		cfd, err := unix.Openat(fd, n, unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
		if err != nil {
			return err
		}
		if err := removeChildren(cfd, dev, child, mountinfo); err != nil {
			return err
		}
		if err := unix.Unlinkat(fd, n, unix.AT_REMOVEDIR); err != nil {
			return err
		}
	}
	return nil
}
