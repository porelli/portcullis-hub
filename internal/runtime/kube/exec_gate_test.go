package kube

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/rest"

	"github.com/portcullis/hub/internal/fsutil"
)

// syncBuf is a writer the test reads while the exec writes.
type syncBuf struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (s *syncBuf) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.Write(p)
}

func (s *syncBuf) Len() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.Len()
}

// TestExecCutOnStandBy (final review I1): an exec stream started while
// leading (a restore streaming into a PVC: hub volcopy in) ends the moment
// the fence stands by for good, although its caller's context (an op's
// context.Background()) never does.
func TestExecCutOnStandBy(t *testing.T) {
	up := websocket.Upgrader{Subprotocols: []string{"v5.channel.k8s.io", "v4.channel.k8s.io"}}
	closed := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, err := up.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer c.Close()
		go func() { // the reader sees the client go away
			for {
				if _, _, err := c.ReadMessage(); err != nil {
					close(closed)
					return
				}
			}
		}()
		for { // stdout (channel 1) every 50 ms, never an exit status
			if err := c.WriteMessage(websocket.BinaryMessage, append([]byte{1}, "chunk\n"...)); err != nil {
				return
			}
			select {
			case <-closed:
				return
			case <-time.After(50 * time.Millisecond):
			}
		}
	}))
	defer srv.Close()
	cfg := &rest.Config{Host: srv.URL}
	cs, err := kubernetes.NewForConfig(cfg)
	if err != nil {
		t.Fatal(err)
	}
	lost := make(chan struct{})
	var standingBy bool
	var mu sync.Mutex
	fsutil.SetWriteGate(func() error {
		mu.Lock()
		defer mu.Unlock()
		if standingBy {
			return errStandingBy
		}
		return nil
	})
	fsutil.SetWriteGateLost(lost)
	t.Cleanup(func() { fsutil.SetWriteGate(nil); fsutil.SetWriteGateLost(nil) })

	out := &syncBuf{}
	done := make(chan error, 1)
	go func() {
		done <- RemoteExec{Client: cs, Config: cfg}.Exec(context.Background(), "portcullis-apps", "helper", "c",
			[]string{"hub", "volcopy", "in", "/vol"}, nil, out, &syncBuf{})
	}()
	deadline := time.Now().Add(5 * time.Second)
	for out.Len() == 0 {
		select {
		case err := <-done:
			t.Fatalf("the exec ended before the stand-by: %v", err)
		default:
		}
		if time.Now().After(deadline) {
			t.Fatal("the exec never streamed")
		}
		time.Sleep(10 * time.Millisecond)
	}
	mu.Lock()
	standingBy = true
	mu.Unlock()
	close(lost)
	select {
	case err := <-done:
		if err == nil {
			t.Fatal("a cut exec reported success")
		}
	case <-time.After(3 * time.Second):
		t.Fatal("the exec kept streaming after the stand-by")
	}
	select {
	case <-closed:
	case <-time.After(3 * time.Second):
		t.Fatal("the stream's connection stayed open after the stand-by")
	}
}
