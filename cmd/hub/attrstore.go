package main

import (
	"context"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/lldap"
)

// invalidatingAttrs is the Hub's setting-attribute store (LLDAP) whose
// writes drop the directory's shared recent read (directory.Service.
// Invalidate): a Hub-side change is never served from a read that began
// before it.
type invalidatingAttrs struct {
	*lldap.Client
	dir *directory.Service
}

func (a invalidatingAttrs) AddHiddenUserAttribute(ctx context.Context, name string) error {
	defer a.dir.Invalidate()
	return a.Client.AddHiddenUserAttribute(ctx, name)
}

func (a invalidatingAttrs) DeleteUserAttribute(ctx context.Context, name string) error {
	defer a.dir.Invalidate()
	return a.Client.DeleteUserAttribute(ctx, name)
}

func (a invalidatingAttrs) SetUserAttributes(ctx context.Context, user string, set map[string][]string, remove []string) error {
	defer a.dir.Invalidate()
	return a.Client.SetUserAttributes(ctx, user, set, remove)
}
