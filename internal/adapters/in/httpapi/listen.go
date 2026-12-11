package httpapi

import (
	"errors"
	"fmt"
	"net"
	"net/http"
	"syscall"
	"time"

	"github.com/wahidyankf/media-glance/internal/application"
	"github.com/wahidyankf/media-glance/internal/domain/registry"
)

// The limits of a viewer's HTTP server.
const (
	readHeaderTimeout = 5 * time.Second
	idleTimeout       = 30 * time.Second
	maxHeaderBytes    = 16 * 1024
)

// ErrPortsOccupied reports that every viewer port is taken.
var ErrPortsOccupied = errors.New("all media viewer ports 57300–57399 are occupied")

// Lifecycle is a server that serves one listener until it closes.
type Lifecycle interface {
	Serve(listener net.Listener) error
	Close() error
}

// ListenOps are the socket calls of the transport: bind a listener and make a server for a handler.
type ListenOps struct {
	Listen func(network, address string) (net.Listener, error)
	Server func(handler http.Handler) Lifecycle
}

// SystemListen returns the operating system's listener and the viewer's HTTP server limits.
func SystemListen() ListenOps {
	return ListenOps{Listen: net.Listen, Server: func(handler http.Handler) Lifecycle { return NewServer(handler) }}
}

// NewServer returns an HTTP server for handler with the viewer's timeouts and header limit.
func NewServer(handler http.Handler) *http.Server {
	return &http.Server{
		Handler: handler, ReadHeaderTimeout: readHeaderTimeout, IdleTimeout: idleTimeout, MaxHeaderBytes: maxHeaderBytes,
	}
}

// ListenPort binds the first free loopback port of the viewer range.
func ListenPort(listen func(network, address string) (net.Listener, error)) (net.Listener, int, error) {
	for port := registry.LowPort; port <= registry.HighPort; port++ {
		listener, err := listen("tcp4", registry.Host(port))
		if err == nil {
			return listener, port, nil
		}
		if !errors.Is(err, syscall.EADDRINUSE) {
			return nil, 0, fmt.Errorf("bind media viewer: %w", err)
		}
	}
	return nil, 0, ErrPortsOccupied
}

// Listen binds a viewer port and returns its endpoint; each session it binds is served by a handler with opts.
func Listen(ops ListenOps, opts Options) (*application.Endpoint, error) {
	listener, port, err := ListenPort(ops.Listen)
	if err != nil {
		return nil, err
	}
	return &application.Endpoint{
		Port: port,
		Bind: func(session application.Session) *application.Server {
			server := ops.Server(NewHandler(session, opts))
			return &application.Server{
				Serve: func() error {
					if err := server.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
						return err
					}
					return nil
				},
				Close: server.Close,
			}
		},
		Close: func() error {
			if err := listener.Close(); err != nil && !errors.Is(err, net.ErrClosed) {
				return err //nolint:wrapcheck // the close error text is part of the command line output
			}
			return nil
		},
	}, nil
}
