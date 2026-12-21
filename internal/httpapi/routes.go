package httpapi

import "strings"

// Route is one registered ServeMux pattern, split: Method is "" for a
// pattern without one (a handler that checks the method itself, often a
// prefix such as "/api/templates/status/"); Pattern is the rest (host and
// path, Go 1.22 wildcards as written).
type Route struct{ Method, Pattern string }

// Routes is every pattern the Hub and people listeners register, in
// registration order (recordingMux; api/openapi.yaml is checked against
// it by TestOpenAPICoversEveryRoute). The CLI and MCP listeners are not
// UI APIs and are not listed.
func (s *Server) Routes() (hub, people []Route) {
	return toRoutes(s.hubMux().patterns), toRoutes(s.peopleMux().patterns)
}

func toRoutes(patterns []string) []Route {
	out := make([]Route, 0, len(patterns))
	for _, p := range patterns {
		out = append(out, splitPattern(p))
	}
	return out
}

// splitPattern splits "[METHOD ]path" (http.ServeMux's pattern syntax).
func splitPattern(p string) Route {
	if m, rest, ok := strings.Cut(p, " "); ok && m != "" && !strings.ContainsAny(m, "/{") {
		return Route{Method: m, Pattern: strings.TrimLeft(rest, " \t")}
	}
	return Route{Pattern: p}
}
