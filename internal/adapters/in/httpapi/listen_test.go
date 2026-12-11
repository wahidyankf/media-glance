package httpapi_test

import (
	"errors"
	"net/http"
	"slices"
	"syscall"
	"testing"

	"github.com/wahidyankf/media-glance/internal/adapters/in/httpapi"
	"github.com/wahidyankf/media-glance/internal/application"
	"github.com/wahidyankf/media-glance/internal/testkit"
)

func TestListenPortSkipsOccupiedPorts(t *testing.T) {
	t.Parallel()
	var tried []string
	listener := &testkit.Listener{}
	listen := testkit.ListenAt(func(address string) (*testkit.Listener, error) {
		tried = append(tried, address)
		if len(tried) < 3 {
			return nil, syscall.EADDRINUSE
		}
		return listener, nil
	})
	got, port, err := httpapi.ListenPort(listen)
	if err != nil || got != listener || port != 57302 || !slices.Equal(tried, []string{"127.0.0.1:57300", "127.0.0.1:57301", "127.0.0.1:57302"}) {
		t.Fatalf("listen = %v %d %v %v", got, port, err, tried)
	}
	_, _, err = httpapi.ListenPort(testkit.ListenFailing(testkit.ErrBoundary))
	if err == nil || err.Error() != "bind media viewer: injected boundary failure" {
		t.Fatalf("bind failure: %v", err)
	}
	_, _, err = httpapi.ListenPort(testkit.ListenFailing(syscall.EADDRINUSE))
	if !errors.Is(err, httpapi.ErrPortsOccupied) || err.Error() != "all media viewer ports 57300–57399 are occupied" {
		t.Fatalf("occupied: %v", err)
	}
}

func TestListenBindsSessionsToServers(t *testing.T) {
	t.Parallel()
	listener := &testkit.Listener{}
	servers := []*testkit.Server{{}, {ServeErr: http.ErrServerClosed}, {ServeErr: testkit.ErrBoundary}}
	next := 0
	ops := httpapi.ListenOps{
		Listen: testkit.Listening(listener),
		Server: func(http.Handler) httpapi.Lifecycle {
			server := servers[next]
			next++
			return server
		},
	}
	endpoint, err := httpapi.Listen(ops, httpapi.Options{})
	if err != nil || endpoint.Port != 57300 {
		t.Fatalf("endpoint = %+v %v", endpoint, err)
	}
	for i, want := range []error{nil, nil, testkit.ErrBoundary} {
		server := endpoint.Bind(application.Session{})
		if err := server.Serve(); !errors.Is(err, want) {
			t.Errorf("server %d: %v", i, err)
		}
		if err := server.Close(); err != nil {
			t.Fatal(err)
		}
	}
	if err := endpoint.Close(); err != nil {
		t.Fatal(err)
	}
	listener.CloseErr = testkit.ErrListenerClosed
	if err := endpoint.Close(); err != nil {
		t.Fatalf("closed listener: %v", err)
	}
	listener.CloseErr = testkit.ErrBoundary
	if err := endpoint.Close(); !errors.Is(err, testkit.ErrBoundary) {
		t.Fatalf("close failure: %v", err)
	}
	if _, err := httpapi.Listen(httpapi.ListenOps{Listen: testkit.ListenFailing(testkit.ErrBoundary)}, httpapi.Options{}); err == nil {
		t.Fatal("bind failure ignored")
	}
}

func TestSystemListenUsesTheViewerLimits(t *testing.T) {
	t.Parallel()
	ops := httpapi.SystemListen()
	if ops.Listen == nil || ops.Server == nil {
		t.Fatal("system operations unset")
	}
	server, ok := ops.Server(http.NotFoundHandler()).(*http.Server)
	if !ok || server.ReadHeaderTimeout.Seconds() != 5 || server.IdleTimeout.Seconds() != 30 || server.MaxHeaderBytes != 16*1024 {
		t.Fatalf("server = %+v", server)
	}
}
