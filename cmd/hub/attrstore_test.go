package main

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/hub"
	"github.com/portcullis/hub/internal/lldap"
	"github.com/portcullis/hub/internal/lldap/lldaptest"
)

// Every write of the Hub's setting-attribute store drops the directory's
// shared recent read: the next read is a new one.
func TestAttrStoreWritesInvalidate(t *testing.T) {
	ll := lldaptest.New(t, "portcullis-hub", "service-password-0123456789")
	ll.AddUser("alice", "alice@example.org", "Alice", "")
	cred := t.TempDir()
	os.WriteFile(filepath.Join(cred, "username"), []byte("portcullis-hub\n"), 0o600)
	os.WriteFile(filepath.Join(cred, "password"), []byte("service-password-0123456789\n"), 0o600)
	client := lldap.New(ll.HTTP.URL, ll.LDAPURL(), ll.BaseDN, cred)
	dir := &directory.Service{LLDAP: client}
	var store hub.AttrStore = invalidatingAttrs{Client: client, dir: dir}
	ctx := context.Background()
	read := func() int {
		t.Helper()
		if _, err := dir.Membership(ctx, time.Now()); err != nil {
			t.Fatal(err)
		}
		return ll.Reads()["users"]
	}
	n := read()
	if read() != n {
		t.Fatal("the shared recent read was not reused")
	}
	for _, w := range []struct {
		name  string
		write func() error
	}{
		{"AddHiddenUserAttribute", func() error { return store.AddHiddenUserAttribute(ctx, "ps-x") }},
		{"SetUserAttributes", func() error { return store.SetUserAttributes(ctx, "alice", map[string][]string{"ps-x": {"1"}}, nil) }},
		{"DeleteUserAttribute", func() error { return store.DeleteUserAttribute(ctx, "ps-x") }},
	} {
		name, write := w.name, w.write
		if err := write(); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if got := read(); got != n+1 {
			t.Fatalf("after %s: %d whole-directory reads, want %d (not invalidated)", name, got, n+1)
		}
		n++
	}
}
