package hub

import (
	"context"
	"encoding/json"
	"reflect"
	"strings"
	"testing"

	"github.com/portcullis/hub/internal/state"
	"github.com/portcullis/hub/internal/uiroute"
)

// TestVPNDeviceManageLink: a marketplace provider's device links to its
// instance's VPN tab, labelled with the instance's name (provider_label
// too); a built-in device has no link and the built-in label.
func TestVPNDeviceManageLink(t *testing.T) {
	nb := meshTemplate("netbird", "100.64.0.0/10", "oidc_sub")
	nb[0] = strings.Replace(nb[0], "name: Mesh\n", "name: NetBird\n", 1)
	v := newVPNFixtureExtra(t, nil, map[string][2]string{"netbird": nb}, VPNModeApps)
	v.h.SetFreshAuth(ListenerPeopleVPN, &vpnFresh{now: v.clock})
	v.h.SetFreshAuthReadyForTest(true)
	v.engine.mu.Lock()
	v.engine.containers = append(v.engine.containers, container("portcullis-netbird-glue", "portcullis-netbird", "glue", "running"),
		container("portcullis-netbird-gw", "portcullis-netbird", "gateway", "running"))
	v.engine.mu.Unlock()
	ctx := context.Background()
	if _, err := v.h.AddVPNDevice(ctx, "alice", "laptop", keyOf(2), okProof); err != nil {
		t.Fatal(err)
	}
	v.wire(t, "netbird")
	v.devicesOut = devicesDoc("100.64.0.1", hookDev("7", "100.64.0.7", "sub-alice"))
	v.h.runVPNProvider(ctx, "netbird")
	v.wire(t, "wgplain")
	v.h.mu.Lock()
	if v.h.st.VPN.Static == nil {
		v.h.st.VPN.Static = map[string][]state.VPNStatic{}
	}
	v.h.st.VPN.Static["wgplain"] = []state.VPNStatic{{IP: "10.8.0.9", User: "alice", Name: "desk"}}
	v.h.mu.Unlock()

	byProvider := map[string]VPNDeviceView{}
	for _, d := range v.h.VPNDevices(ctx, "alice") {
		byProvider[d.Provider] = d
	}
	if len(byProvider) != 3 {
		t.Fatalf("devices: %+v", byProvider)
	}
	b := byProvider["builtin"]
	if b.Manage != nil || b.ProviderLabel != "Built-in (WireGuard)" || !b.Managed {
		t.Errorf("built-in: %+v", b)
	}
	raw, _ := json.Marshal(b)
	if strings.Contains(string(raw), `"manage"`) {
		t.Errorf("built-in JSON has manage: %s", raw)
	}
	n := byProvider["netbird"]
	want := &uiroute.Link{Route: "/apps/instance/", Params: map[string]string{"id": "netbird", "tab": "vpn"}, Label: "Manage in NetBird"}
	if n.Managed || n.ProviderLabel != "NetBird" || !reflect.DeepEqual(n.Manage, want) {
		t.Errorf("netbird: %+v (manage %+v)", n, n.Manage)
	}
	raw, _ = json.Marshal(n)
	if !strings.Contains(string(raw), `"manage":{"route":"/apps/instance/","params":{"id":"netbird","tab":"vpn"},"label":"Manage in NetBird"}`) {
		t.Errorf("netbird JSON: %s", raw)
	}
	s := byProvider["wgplain"]
	want = &uiroute.Link{Route: "/apps/instance/", Params: map[string]string{"id": "wgplain", "tab": "vpn"}, Label: "Manage in Plain WireGuard"}
	if s.Managed || s.ProviderLabel != "Plain WireGuard" || !reflect.DeepEqual(s.Manage, want) {
		t.Errorf("static: %+v (manage %+v)", s, s.Manage)
	}
	// The host CLI's and the admin list's views carry it too.
	for _, d := range v.h.AllVPNDevices(ctx, "alice") {
		if d.Provider == "netbird" && !reflect.DeepEqual(d.Manage, &uiroute.Link{Route: "/apps/instance/", Params: map[string]string{"id": "netbird", "tab": "vpn"}, Label: "Manage in NetBird"}) {
			t.Errorf("AllVPNDevices: %+v", d)
		}
	}
}
