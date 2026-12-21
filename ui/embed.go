// Package ui embeds the Next.js static exports in ui/dist (make ui) and
// serves them, one app per listener: the Hub listener only dist/hub, the
// people listener only dist/people.
package ui

import "embed"

// dist is ui/dist. all: keeps _next/ (a leading underscore); a fresh
// checkout has only README.md, which is never served.
//
//go:embed all:dist
var dist embed.FS
