package testkit

import (
	"net"
	"net/http"
	"sync"
)

// ListenFunc has the shape of the listen operation that the HTTP adapter binds with.
type ListenFunc = func(network, address string) (net.Listener, error)

// ErrListenerClosed is the error a closed listener reports.
var ErrListenerClosed = net.ErrClosed

// Listener is a listener double. Accept fails with Err when it is set; otherwise it blocks until
// Close. Accepted, when set, is closed at the first Accept call.
type Listener struct {
	Err      error
	CloseErr error
	Accepted chan struct{}

	acceptOnce sync.Once
	initOnce   sync.Once
	closeOnce  sync.Once
	done       chan struct{}
}

func (l *Listener) closed() chan struct{} {
	l.initOnce.Do(func() { l.done = make(chan struct{}) })
	return l.done
}

// Accept reports Err, or blocks until Close and then reports a closed listener.
func (l *Listener) Accept() (net.Conn, error) {
	if l.Accepted != nil {
		l.acceptOnce.Do(func() { close(l.Accepted) })
	}
	if l.Err != nil {
		return nil, l.Err
	}
	<-l.closed()
	return nil, net.ErrClosed
}

// Close ends a blocked Accept and reports CloseErr.
func (l *Listener) Close() error {
	done := l.closed()
	l.closeOnce.Do(func() { close(done) })
	return l.CloseErr
}

// Addr reports the first loopback address of the viewer port range.
func (*Listener) Addr() net.Addr {
	return &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1), Port: firstViewerPort}
}

const firstViewerPort = 57300

// Listening returns a listen function that always hands out listener.
func Listening(listener *Listener) ListenFunc {
	return func(string, string) (net.Listener, error) { return listener, nil }
}

// ListenFailing returns a listen function that always fails with err.
func ListenFailing(err error) ListenFunc {
	return func(string, string) (net.Listener, error) { return nil, err }
}

// ListenAt returns a listen function that asks pick for the listener of each address.
func ListenAt(pick func(address string) (*Listener, error)) ListenFunc {
	return func(_, address string) (net.Listener, error) {
		listener, err := pick(address)
		if err != nil {
			return nil, err
		}
		return listener, nil
	}
}

// Forward returns a listen function that calls the function current returns at each call.
func Forward(current func() ListenFunc) ListenFunc {
	return func(network, address string) (net.Listener, error) { return current()(network, address) }
}

// Server is an HTTP server double. Serve reports ServeErr at once, or, when Wait is set, blocks
// until Close and then reports a closed server. Close reports CloseErr.
type Server struct {
	ServeErr error
	CloseErr error
	Wait     bool

	initOnce  sync.Once
	closeOnce sync.Once
	done      chan struct{}
}

func (s *Server) closed() chan struct{} {
	s.initOnce.Do(func() { s.done = make(chan struct{}) })
	return s.done
}

// Closed is closed once Close has run.
func (s *Server) Closed() <-chan struct{} { return s.closed() }

// Serve reports ServeErr, or waits for Close when Wait is set.
func (s *Server) Serve(net.Listener) error {
	if !s.Wait {
		return s.ServeErr
	}
	<-s.closed()
	return http.ErrServerClosed
}

// Close ends a waiting Serve and reports CloseErr.
func (s *Server) Close() error {
	done := s.closed()
	s.closeOnce.Do(func() { close(done) })
	return s.CloseErr
}
