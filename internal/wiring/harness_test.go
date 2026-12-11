package wiring_test

import (
	"context"
	"encoding/json"
	"io"
	"io/fs"
	"net"
	"net/http"
	"os"
	"syscall"
	"testing"
	"time"

	"github.com/wahidyankf/media-glance/internal/adapters/in/httpapi"
	"github.com/wahidyankf/media-glance/internal/adapters/out/fsworkspace"
	"github.com/wahidyankf/media-glance/internal/application"
	"github.com/wahidyankf/media-glance/internal/domain/preview"
	"github.com/wahidyankf/media-glance/internal/domain/registry"
	"github.com/wahidyankf/media-glance/internal/domain/search"
	"github.com/wahidyankf/media-glance/internal/wiring"
)

// The names these tests use for the program's types and limits.
type (
	workspaceFiles    = application.Workspace
	watchTimer        = application.Timer
	watchSubscription = application.Subscription
	temporaryFile     = wiring.TempFile
	serverLifecycle   = httpapi.Lifecycle
	readyRecord       = registry.Ready
	registryRecord    = registry.Record
	treeEntry         = httpapi.TreeEntry
	fileResult        = httpapi.FileResult
	searchEntry       = httpapi.SearchEntry
)

const (
	previewLimit  = preview.PreviewLimit
	maxWatchPaths = application.MaxWatchPaths
)

// testHost is the host one test runs the program against. Its calls start as the real ones; a test replaces any of
// them, and the program reads the current call each time it makes one. open backs the in-memory workspace and exit
// receives the status of a failed command.
type testHost struct {
	wiring.Host

	open func(name string) (io.ReadSeekCloser, error)
	exit func(status int)
}

// newTestHost returns a host over the real calls of the process.
func newTestHost(t *testing.T) *testHost {
	t.Helper()
	return &testHost{Host: wiring.System()}
}

// live returns a host whose every call forwards to the test host's current call.
func (h *testHost) live() wiring.Host {
	return wiring.Host{
		Args: h.Args, Stdin: h.Stdin, Stdout: h.Stdout, Stderr: h.Stderr,
		OpenRoot:     func(root string) (application.Workspace, error) { return h.OpenRoot(root) },
		Markdown:     func(source []byte, document string) (string, []string, error) { return h.Markdown(source, document) },
		StyleSheet:   func() ([]byte, error) { return h.StyleSheet() },
		Server:       func(handler http.Handler) httpapi.Lifecycle { return h.Server(handler) },
		Listen:       func(network, address string) (net.Listener, error) { return h.Listen(network, address) },
		Subscription: func() (*application.Subscription, error) { return h.Subscription() },
		MimeType:     func(extension string) string { return h.MimeType(extension) },
		Request: func(request *http.Request, timeout time.Duration) (*http.Response, error) {
			return h.Request(request, timeout)
		},
		Eval:     func(path string) (string, error) { return h.Eval(path) },
		Rel:      func(base, target string) (string, error) { return h.Rel(base, target) },
		Stat:     func(path string) (fs.FileInfo, error) { return h.Stat(path) },
		Lstat:    func(path string) (fs.FileInfo, error) { return h.Lstat(path) },
		Readlink: func(path string) (string, error) { return h.Readlink(path) },
		SameFile: func(a, b fs.FileInfo) bool { return h.SameFile(a, b) },
		ReadFile: func(path string) ([]byte, error) { return h.ReadFile(path) },
		ReadDir:  func(path string) ([]fs.DirEntry, error) { return h.ReadDir(path) },
		Mkdir:    func(path string, mode fs.FileMode) error { return h.Mkdir(path, mode) },
		Chmod:    func(path string, mode fs.FileMode) error { return h.Chmod(path, mode) },
		Remove:   func(path string) error { return h.Remove(path) },
		Link:     func(oldname, newname string) error { return h.Link(oldname, newname) },
		Temp:     func(dir, pattern string) (wiring.TempFile, error) { return h.Temp(dir, pattern) },
		Random:   func(b []byte) (int, error) { return h.Random(b) },
		Now:      func() time.Time { return h.Now() },
		NewTimer: func(d time.Duration) *application.Timer { return h.NewTimer(d) },
		Ticker:   func(d time.Duration) *time.Ticker { return h.Ticker(d) },
		After:    func(d time.Duration, f func()) *time.Timer { return h.After(d, f) },
		PID:      func() int { return h.PID() },
		Kill:     func(pid int, signal syscall.Signal) error { return h.Kill(pid, signal) },
		Notify: func(ctx context.Context, signals ...os.Signal) (context.Context, context.CancelFunc) {
			return h.Notify(ctx, signals...)
		},
		Dup:       func(fd int) (int, error) { return h.Dup(fd) },
		Nonblock:  func(fd int, nonblocking bool) error { return h.Nonblock(fd, nonblocking) },
		CloseFD:   func(fd int) error { return h.CloseFD(fd) },
		CloseExec: func(fd int) { h.CloseExec(fd) },
		CloseFile: func(c io.Closer) error { return h.CloseFile(c) },
		NewFile:   func(fd uintptr, name string) io.ReadCloser { return h.NewFile(fd, name) },
	}
}

// program assembles the program over the host's current calls.
func (h *testHost) program() *wiring.Program { return wiring.Build(h.live()) }

// main runs the command line as the binary does and passes a failure status to exit.
func (h *testHost) main() {
	if code := wiring.Run(context.Background(), h.live()); code != 0 {
		h.exit(code)
	}
}

// run runs one command over the given streams and returns its failure.
func (h *testHost) run(args []string, input io.ReadCloser, output io.Writer) error {
	host := h.live()
	host.Stdin, host.Stdout = input, output
	return wiring.Build(host).CLI.Execute(context.Background(), args)
}

// serve runs a session over a canonical root until it stops, writing the ready line to output.
func (h *testHost) serve(ctx context.Context, root, state, initial string, owner int, input io.ReadCloser, output io.Writer) error {
	return h.program().Sessions.Run(ctx, application.RunCommand{
		State: state, Root: root, Owner: owner, Selected: initial, Input: input,
		Ready: func(ready registry.Ready) error { return json.NewEncoder(output).Encode(ready) },
	})
}

func (h *testHost) probe(ctx context.Context, record registryRecord) error {
	return h.program().Registry.Probe(ctx, record)
}

func (h *testHost) listServers(ctx context.Context, state string) ([]readyRecord, error) {
	return h.program().Registry.List(ctx, state)
}

func (h *testHost) stopServer(ctx context.Context, state, instance string) error {
	return h.program().Registry.Stop(ctx, state, instance)
}

// newRecord draws the record of a viewer from the host's random source, process, and clock.
func (h *testHost) newRecord(root string, port, owner int, initial string) (registryRecord, error) {
	return registry.New(h.program().Entropy, registry.Params{
		Root: root, Port: port, Owner: owner, Initial: initial, PID: h.PID(), Started: h.Now(),
	})
}

func (h *testHost) writeRecord(state string, record registryRecord) error {
	return h.program().Store.Publish(state, record)
}

func (h *testHost) stageRecord(state string, record registryRecord) (string, error) {
	return h.program().Store.Stage(state, record)
}

func (h *testHost) publishRecord(state string, record registryRecord, temporary string) error {
	return h.program().Store.Commit(state, record, temporary)
}

func (h *testHost) removeRecord(state, instance string) error {
	return h.program().Store.Remove(state, instance)
}

func (h *testHost) readRecord(state, instance string) (registryRecord, []byte, error) {
	return h.program().Store.Read(state, instance)
}

func (h *testHost) listenPort() (net.Listener, int, error) { return httpapi.ListenPort(h.Listen) }

func (h *testHost) resolvePath(root, name string) (string, fs.FileInfo, error) {
	return application.ResolvePath(h.program().Paths, root, name)
}

// openWorkspace opens a workspace on the host file system.
func (h *testHost) openWorkspace(name string) (workspaceFiles, error) {
	return fsworkspace.NewOpener(fsworkspace.System()).Open(name)
}

// viewer is one served workspace: its record, its workspace capability, and how it stops.
type viewer struct {
	root   string
	files  workspaceFiles
	record registryRecord
	stop   func()
	h      *testHost
}

func (v *viewer) browser() *application.Browser {
	p := v.h.program()
	return application.NewBrowser(v.root, v.files, application.BrowseDeps{
		Paths: p.Paths, Render: p.Render, Clock: p.Clock, Diag: p.Diag,
	})
}

func (v *viewer) watcher() *application.Watcher {
	p := v.h.program()
	return application.NewWatcher(v.browser(), application.WatchDeps{
		Subscribe: func() (*application.Subscription, error) { return v.h.Subscription() }, Clock: p.Clock, Diag: p.Diag,
	})
}

func (v *viewer) handler() *httpapi.Handler {
	return httpapi.NewHandler(application.Session{
		Record: v.record, Browser: v.browser(), Watcher: v.watcher(), Stop: v.stop,
	}, v.h.program().Handler)
}

func (v *viewer) ServeHTTP(w http.ResponseWriter, r *http.Request) { v.handler().ServeHTTP(w, r) }

func (v *viewer) events(w http.ResponseWriter, r *http.Request) { v.handler().Events(w, r) }

func (v *viewer) syntaxCSS(w http.ResponseWriter, r *http.Request) { v.handler().SyntaxCSS(w, r) }

func (v *viewer) canonicalFileParent(name string) string {
	return v.watcher().CanonicalFileParent(name)
}

func (v *viewer) watchPaths(dirs []string, selected string) []string {
	return v.watcher().WatchPaths(dirs, selected)
}

// searchWorkspace walks the workspace within limits on a clock that reads now.
func (v *viewer) searchWorkspace(ctx context.Context, query string, limits search.Limits, now func() time.Time) ([]search.Entry, bool) {
	p := v.h.program()
	return application.NewBrowser(v.root, v.files, application.BrowseDeps{
		Paths: p.Paths, Render: p.Render, Clock: fixedClock{Clock: p.Clock, now: now}, Diag: p.Diag,
	}).Scan(ctx, query, limits)
}

// fixedClock is a clock whose time is read from now.
type fixedClock struct {
	application.Clock

	now func() time.Time
}

func (c fixedClock) Now() time.Time {
	if c.now == nil {
		return c.Clock.Now()
	}
	return c.now()
}
