// Package application holds the use cases of the viewer and the ports they depend on. It decides what to do; the
// adapters decide how, and the wiring package connects them.
package application

import (
	"context"
	"errors"
	"io"
	"io/fs"

	"github.com/wahidyankf/media-glance/internal/domain/registry"
)

// ErrProcessGone matches the error of a process probe when the process no longer exists.
var ErrProcessGone = errors.New("process is gone")

// Gone reports whether a process probe failed because the process has ended.
func Gone(err error) bool {
	return errors.Is(err, ErrProcessGone)
}

// Processes inspects the processes a viewer depends on.
type Processes interface {
	// Self returns the viewer's own process identifier.
	Self() int
	// Alive returns nil while a process exists, and an error matching ErrProcessGone once it has ended.
	Alive(pid int) error
	// NotifyContext returns a context that ends on an interrupt or a termination signal.
	NotifyContext(ctx context.Context) (context.Context, context.CancelFunc)
}

// Workspace is the capability held for a server's lifetime. Every name is relative to its root, and reads stay
// beneath the root even when a symbolic link changes after validation.
type Workspace interface {
	Open(name string) (io.ReadSeekCloser, error)
	OpenDir(name string) (fs.ReadDirFile, error)
	Stat(name string) (fs.FileInfo, error)
	ReadDir(name string) ([]fs.DirEntry, error)
	Close() error
}

// Paths resolves absolute paths on the host, following symbolic links.
type Paths interface {
	EvalSymlinks(path string) (string, error)
	Rel(base, target string) (string, error)
	Stat(path string) (fs.FileInfo, error)
	Lstat(path string) (fs.FileInfo, error)
	Readlink(path string) (string, error)
	SameFile(a, b fs.FileInfo) bool
}

// Renderer turns workspace content into inert HTML.
type Renderer interface {
	// Markdown renders a document and returns the workspace assets it references.
	Markdown(source []byte, document string) (string, []string, error)
	// Highlight returns class-based HTML for a recognised source file.
	Highlight(name string, source []byte) (string, bool)
	// StyleSheet returns the token rules for both viewer themes.
	StyleSheet() ([]byte, error)
}

// Subscription is one set of watched folders. Events signals a change; it closes when the subscription ends.
type Subscription struct {
	Events <-chan struct{}
	Errors <-chan error
	Add    func(dir string) error
	List   func() []string
	Close  func() error
}

// RegistryStore keeps the private records of running viewers in a state directory.
type RegistryStore interface {
	Publish(state string, record registry.Record) error
	Read(state, instance string) (registry.Record, []byte, error)
	Names(state string) ([]string, error)
	Raw(state, name string) ([]byte, error)
	Remove(state, instance string) error
}

// ViewerClient talks to a running viewer over its authenticated loopback routes.
type ViewerClient interface {
	Info(ctx context.Context, record registry.Record) (registry.Ready, error)
	RequestStop(ctx context.Context, record registry.Record) error
}

// Endpoint is a bound loopback listener on Port.
type Endpoint struct {
	Port int
	// Bind returns a server for a session; it does no I/O until Serve.
	Bind func(session Session) *Server
	// Close releases the listener; closing it twice is not an error.
	Close func() error
}

// Server serves one session. Serve blocks until the server closes and returns nil for a normal close.
type Server struct {
	Serve func() error
	Close func() error
}

// Session is what a running viewer serves: its record, its use cases, and how to stop it.
type Session struct {
	Record  registry.Record
	Browser *Browser
	Watcher *Watcher
	Stop    func()
}

// Diagnostics reports a background failure that no caller can receive.
type Diagnostics interface {
	Report(label string, err error)
}
