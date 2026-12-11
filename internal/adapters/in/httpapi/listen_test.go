package httpapi_test

import (
	"errors"
	"net"
	"net/http"
	"syscall"
	"testing"

	"github.com/wahidyankf/media-glance/internal/adapters/in/httpapi"
	"github.com/wahidyankf/media-glance/internal/application"
	"github.com/wahidyankf/media-glance/internal/testkit"
)

// memoryListener is a listener double that accepts nothing.
type memoryListener struct {
	net.Listener

	closeErr error
}

func (l *memoryListener) Close() error { return l.closeErr }

// memoryServer is a server double whose Serve returns serveErr.
type memoryServer struct {
	serveErr error
}

func (s *memoryServer) Serve(net.Listener) error { return s.serveErr }
func (s *memoryServer) Close() error             { return nil }

func TestListenPortSkipsOccupiedPorts(t *testing.T) {
	t.Parallel()
	var tried []string
	listener := &memoryListener{}
	listen := func(network, address string) (net.Listener, error) {
		tried = append(tried, address)
		if len(tried) < 3 {
			return nil, syscall.EADDRINUSE
		}
		return listener, nil
	}
	got, port, err := httpapi.ListenPort(listen)
	if err != nil || got != listener || port != 57302 || tried[0] != "127.0.0.1:57300" {
		t.Fatalf("listen = %v %d %v %v", got, port, err, tried)
	}
	_, _, err = httpapi.ListenPort(func(string, string) (net.Listener, error) { return nil, testkit.ErrBoundary })
	if err == nil || err.Error() != "bind media viewer: injected boundary failure" {
		t.Fatalf("bind failure: %v", err)
	}
	_, _, err = httpapi.ListenPort(func(string, string) (net.Listener, error) { return nil, syscall.EADDRINUSE })
	if !errors.Is(err, httpapi.ErrPortsOccupied) || err.Error() != "all media viewer ports 57300–57399 are occupied" {
		t.Fatalf("occupied: %v", err)
	}
}

func TestListenBindsSessionsToServers(t *testing.T) {
	t.Parallel()
	listener := &memoryListener{}
	servers := []*memoryServer{{}, {serveErr: http.ErrServerClosed}, {serveErr: testkit.ErrBoundary}}
	next := 0
	ops := httpapi.ListenOps{
		Listen: func(string, string) (net.Listener, error) { return listener, nil },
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
	listener.closeErr = net.ErrClosed
	if err := endpoint.Close(); err != nil {
		t.Fatalf("closed listener: %v", err)
	}
	listener.closeErr = testkit.ErrBoundary
	if err := endpoint.Close(); !errors.Is(err, testkit.ErrBoundary) {
		t.Fatalf("close failure: %v", err)
	}
	if _, err := httpapi.Listen(httpapi.ListenOps{Listen: func(string, string) (net.Listener, error) {
		return nil, testkit.ErrBoundary
	}}, httpapi.Options{}); err == nil {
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
