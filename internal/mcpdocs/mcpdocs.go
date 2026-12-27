// Package mcpdocs embeds the docs pages the Hub ships as read-only MCP
// resources (contract §15.10, portcullis://docs/<name>): committed copies
// of portcullis-docs pages, refreshed by sync.sh (go generate).
package mcpdocs

import "embed"

// Docs holds the pages, at the root of the file system.
//
//go:generate sh sync.sh
//go:embed *.md
var Docs embed.FS
