// Package wiring is the composition root: it turns the operating system calls of a Host into the outbound adapters,
// builds the use cases over them, and hands them to the inbound adapters. It is the only package that imports
// adapters.
package wiring

import (
	"context"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"syscall"
	"time"

	"github.com/wahidyankf/media-glance/internal/adapters/in/cli"
	"github.com/wahidyankf/media-glance/internal/adapters/in/httpapi"
	"github.com/wahidyankf/media-glance/internal/adapters/out/diag"
	"github.com/wahidyankf/media-glance/internal/adapters/out/fsworkspace"
	"github.com/wahidyankf/media-glance/internal/adapters/out/ownerpipe"
	"github.com/wahidyankf/media-glance/internal/adapters/out/process"
	"github.com/wahidyankf/media-glance/internal/adapters/out/registryfs"
	"github.com/wahidyankf/media-glance/internal/adapters/out/render"
	"github.com/wahidyankf/media-glance/internal/adapters/out/viewerclient"
	"github.com/wahidyankf/media-glance/internal/application"
	"github.com/wahidyankf/media-glance/web"
)

// Version is the release the command line reports.
const Version = "v0.6.0"

// TempFile is a new temporary file and its name.
type TempFile interface {
	io.WriteCloser
	Name() string
}

// Host is every operating system call the program makes and its standard streams. System returns the real ones; a
// test replaces any of them.
type Host struct {
	Args   []string
	Stdin  io.ReadCloser
	Stdout io.Writer
	Stderr *log.Logger

	OpenRoot     func(root string) (application.Workspace, error)
	Markdown     func(source []byte, document string) (string, []string, error)
	StyleSheet   func() ([]byte, error)
	Server       func(handler http.Handler) httpapi.Lifecycle
	Listen       func(network, address string) (net.Listener, error)
	Subscription func() (*application.Subscription, error)
	MimeType     func(extension string) string
	Request      func(request *http.Request, timeout time.Duration) (*http.Response, error)

	Eval     func(path string) (string, error)
	Rel      func(base, target string) (string, error)
	Stat     func(path string) (fs.FileInfo, error)
	Lstat    func(path string) (fs.FileInfo, error)
	Readlink func(path string) (string, error)
	SameFile func(a, b fs.FileInfo) bool
	ReadFile func(path string) ([]byte, error)
	ReadDir  func(path string) ([]fs.DirEntry, error)
	Mkdir    func(path string, mode fs.FileMode) error
	Chmod    func(path string, mode fs.FileMode) error
	Remove   func(path string) error
	Link     func(oldname, newname string) error
	Temp     func(dir, pattern string) (TempFile, error)

	Random   func(b []byte) (int, error)
	Now      func() time.Time
	NewTimer func(d time.Duration) *application.Timer
	Ticker   func(d time.Duration) *time.Ticker
	After    func(d time.Duration, f func()) *time.Timer

	PID    func() int
	Kill   func(pid int, signal syscall.Signal) error
	Notify func(ctx context.Context, signals ...os.Signal) (context.Context, context.CancelFunc)

	Dup       func(fd int) (int, error)
	Nonblock  func(fd int, nonblocking bool) error
	CloseFD   func(fd int) error
	CloseExec func(fd int)
	CloseFile func(c io.Closer) error
	NewFile   func(fd uintptr, name string) io.ReadCloser
}

// Program is the assembled program: the command line and the parts it is built from.
type Program struct {
	CLI       *cli.App
	Sessions  *application.Sessions
	Registry  *application.Registry
	Store     *registryfs.Store
	Paths     application.Paths
	Clock     application.Clock
	Diag      application.Diagnostics
	Render    application.Renderer
	OwnerPipe *ownerpipe.Pipe
	Entropy   io.Reader
	Handler   httpapi.Options
	Listen    httpapi.ListenOps
}

// Run runs the command line of h and returns the process exit status.
func Run(ctx context.Context, h Host) int {
	return Build(h).CLI.Run(ctx, h.Args)
}

// Build assembles the program over the calls of h.
func Build(host Host) *Program {
	report := diag.New(host.Stderr.Writer())
	program := &Program{
		Paths: fsworkspace.NewPaths(fsworkspace.PathOps{
			EvalSymlinks: host.Eval, Rel: host.Rel, Stat: host.Stat, Lstat: host.Lstat, Readlink: host.Readlink, SameFile: host.SameFile,
		}),
		Clock:  &hostClock{host: host},
		Diag:   report,
		Render: &hostRender{host: host},
		Store: registryfs.New(registryfs.Ops{
			MkdirAll: host.Mkdir, Chmod: host.Chmod, CreateTemp: tempFiles(host.Temp), Link: host.Link, Remove: host.Remove,
			Lstat: host.Lstat, ReadFile: host.ReadFile, ReadDir: host.ReadDir,
		}),
		OwnerPipe: ownerpipe.New(ownerpipe.Ops{
			Dup: host.Dup, CloseOnExec: host.CloseExec, SetNonblock: host.Nonblock, CloseFD: host.CloseFD, NewFile: host.NewFile,
			CloseFile: host.CloseFile,
		}),
		Entropy: readerFunc(host.Random),
		Listen:  httpapi.ListenOps{Listen: host.Listen, Server: host.Server},
	}
	program.Handler = httpapi.Options{Assets: web.Assets(), MimeType: host.MimeType, Clock: program.Clock, Diag: report}
	program.Registry = application.NewRegistry(program.Store, viewerclient.New(viewerclient.Ops{Request: host.Request}, report))
	program.Sessions = application.NewSessions(application.SessionDeps{
		Paths: program.Paths, Processes: process.New(process.Ops{PID: host.PID, Kill: host.Kill, Notify: host.Notify}),
		OwnerPipe: program.OwnerPipe.Interruptible,
		Listen:    func() (*application.Endpoint, error) { return httpapi.Listen(program.Listen, program.Handler) },
		Entropy:   program.Entropy, Clock: program.Clock, Workspaces: host.OpenRoot, Registry: program.Registry, Render: program.Render,
		Subscribe: host.Subscription, Diag: report,
	})
	program.CLI = &cli.App{
		Version: Version, Sessions: program.Sessions, Registry: program.Registry, Stdin: host.Stdin, Stdout: host.Stdout, Stderr: host.Stderr,
	}
	return program
}

// tempFiles adapts a temporary file call to the registry store's.
func tempFiles(temp func(dir, pattern string) (TempFile, error)) func(dir, pattern string) (io.WriteCloser, string, error) {
	return func(dir, pattern string) (io.WriteCloser, string, error) {
		file, err := temp(dir, pattern)
		if err != nil {
			return nil, "", err
		}
		return file, file.Name(), nil
	}
}

// readerFunc reads random bytes through a read call.
type readerFunc func(b []byte) (int, error)

// Read forwards to the read call.
func (read readerFunc) Read(b []byte) (int, error) { return read(b) }

// hostClock is the Clock port over the clock calls of a host.
type hostClock struct{ host Host }

// Now returns the host's time.
func (c *hostClock) Now() time.Time { return c.host.Now() }

// NewTimer starts a host timer.
func (c *hostClock) NewTimer(d time.Duration) *application.Timer { return c.host.NewTimer(d) }

// NewTicker starts a host ticker.
func (c *hostClock) NewTicker(d time.Duration) *application.Ticker {
	ticker := c.host.Ticker(d)
	return &application.Ticker{C: ticker.C, Stop: ticker.Stop}
}

// AfterFunc calls f after d on the host's clock.
func (c *hostClock) AfterFunc(d time.Duration, f func()) { c.host.After(d, f) }

// hostRender is the Renderer port over the host's Markdown renderer and stylesheet and the syntax highlighter.
type hostRender struct{ host Host }

// Markdown renders a document through the host.
func (r *hostRender) Markdown(source []byte, document string) (string, []string, error) {
	return r.host.Markdown(source, document)
}

// Highlight highlights a source file.
func (r *hostRender) Highlight(name string, source []byte) (string, bool) {
	return render.HighlightFile(name, source)
}

// StyleSheet returns the host's syntax stylesheet.
func (r *hostRender) StyleSheet() ([]byte, error) { return r.host.StyleSheet() }
