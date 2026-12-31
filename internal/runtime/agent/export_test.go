package agent

import "context"

// DeleteHelperForTest exposes deleteHelper to the external tests.
func (b *Backend) DeleteHelperForTest(id string) { b.deleteHelper(id) }

// HostCarePutForTest exposes hostCarePut (route an agentapi.ExtraRoutes
// name, body sent as is) to the external tests.
func (b *Backend) HostCarePutForTest(ctx context.Context, route string, body []byte) error {
	return b.hostCarePut(ctx, route, body)
}
