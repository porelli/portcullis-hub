package httpapi

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// POST /host/db/core-postgres (contract §13.19 "Core databases"): a
// refusal is a plain HTTP error; a strict body.
func TestHostDBCorePostgres(t *testing.T) {
	d := newAvailEnv(t, false, nil)
	srv := httptest.NewServer(HostHandler(d.s.Hub))
	defer srv.Close()
	post := func(body string) (int, string) {
		resp, err := http.Post(srv.URL+"/host/db/core-postgres", "application/json", strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		b, _ := io.ReadAll(resp.Body)
		return resp.StatusCode, string(b)
	}
	if code, body := post(`{"cmd":"status","bogus":1}`); code != 400 {
		t.Fatalf("unknown field: %d %s", code, body)
	}
	// The route answers on Docker (not only on Kubernetes): no core
	// volume in the fixture, so the Hub's own refusal.
	if code, body := post(`{"cmd":"status","from":0,"to":0,"check":true}`); code != 404 || !strings.Contains(body, "core's PostgreSQL volume portcullis_postgres_data doesn't exist") {
		t.Fatalf("status: %d %s", code, body)
	}
}
