package wiring_test

import (
	"context"
	"encoding/json"
	"io"
	"io/fs"
	"net/http"
	"os"
	"syscall"
	"testing"
	"time"

	"github.com/wahidyankf/media-glance/internal/testkit"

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
func (host *testHost) live() wiring.Host {
	return wiring.Host{
		Args: host.Args, Stdin: host.Stdin, Stdout: host.Stdout, Stderr: host.Stderr,
		OpenRoot:     func(root string) (application.Workspace, error) { return host.OpenRoot(root) },
		Markdown:     func(source []byte, document string) (string, []string, error) { return host.Markdown(source, document) },
		StyleSheet:   func() ([]byte, error) { return host.StyleSheet() },
		Server:       func(handler http.Handler) httpapi.Lifecycle { return host.Server(handler) },
		Listen:       testkit.Forward(func() testkit.ListenFunc { return host.Listen }),
		Subscription: func() (*application.Subscription, error) { return host.Subscription() },
		MimeType:     func(extension string) string { return host.MimeType(extension) },
		Request: func(request *http.Request, timeout time.Duration) (*http.Response, error) {
			return host.Request(request, timeout)
		},
		Eval:     func(path string) (string, error) { return host.Eval(path) },
		Rel:      func(base, target string) (string, error) { return host.Rel(base, target) },
		Stat:     func(path string) (fs.FileInfo, error) { return host.Stat(path) },
		Lstat:    func(path string) (fs.FileInfo, error) { return host.Lstat(path) },
		Readlink: func(path string) (string, error) { return host.Readlink(path) },
		SameFile: func(a, b fs.FileInfo) bool { return host.SameFile(a, b) },
		ReadFile: func(path string) ([]byte, error) { return host.ReadFile(path) },
		ReadDir:  func(path string) ([]fs.DirEntry, error) { return host.ReadDir(path) },
		Mkdir:    func(path string, mode fs.FileMode) error { return host.Mkdir(path, mode) },
		Chmod:    func(path string, mode fs.FileMode) error { return host.Chmod(path, mode) },
		Remove:   func(path string) error { return host.Remove(path) },
		Link:     func(oldname, newname string) error { return host.Link(oldname, newname) },
		Temp:     func(dir, pattern string) (wiring.TempFile, error) { return host.Temp(dir, pattern) },
		Random:   func(b []byte) (int, error) { return host.Random(b) },
		Now:      func() time.Time { return host.Now() },
		NewTimer: func(d time.Duration) *application.Timer { return host.NewTimer(d) },
		Ticker:   func(d time.Duration) *time.Ticker { return host.Ticker(d) },
		After:    func(d time.Duration, f func()) *time.Timer { return host.After(d, f) },
		PID:      func() int { return host.PID() },
		Kill:     func(pid int, signal syscall.Signal) error { return host.Kill(pid, signal) },
		Notify: func(ctx context.Context, signals ...os.Signal) (context.Context, context.CancelFunc) {
			return host.Notify(ctx, signals...)
		},
		Dup:       func(fd int) (int, error) { return host.Dup(fd) },
		Nonblock:  func(fd int, nonblocking bool) error { return host.Nonblock(fd, nonblocking) },
		CloseFD:   func(fd int) error { return host.CloseFD(fd) },
		CloseExec: func(fd int) { host.CloseExec(fd) },
		CloseFile: func(c io.Closer) error { return host.CloseFile(c) },
		NewFile:   func(fd uintptr, name string) io.ReadCloser { return host.NewFile(fd, name) },
	}
}

// program assembles the program over the host's current calls.
func (host *testHost) program() *wiring.Program { return wiring.Build(host.live()) }

// main runs the command line as the binary does and passes a failure status to exit.
func (host *testHost) main() {
	if code := wiring.Run(context.Background(), host.live()); code != 0 {
		host.exit(code)
	}
}

// run runs one command over the given streams and returns its failure.
func (host *testHost) run(args []string, input io.ReadCloser, output io.Writer) error {
	streams := host.live()
	streams.Stdin, streams.Stdout = input, output
	return wiring.Build(streams).CLI.Execute(context.Background(), args)
}

// serve runs a session over a canonical root until it stops, writing the ready line to output.
func (host *testHost) serve(ctx context.Context, root, state string, owner int, input io.ReadCloser, output io.Writer) error {
	return host.program().Sessions.Run(ctx, application.RunCommand{
		State: state, Root: root, Owner: owner, Input: input, Selected: "",
		Ready: func(ready registry.Ready) error { return json.NewEncoder(output).Encode(ready) },
	})
}

func (host *testHost) probe(ctx context.Context, record registryRecord) error {
	return host.program().Registry.Probe(ctx, record)
}

func (host *testHost) listServers(ctx context.Context, state string) ([]readyRecord, error) {
	return host.program().Registry.List(ctx, state)
}

func (host *testHost) stopServer(ctx context.Context, state, instance string) error {
	return host.program().Registry.Stop(ctx, state, instance)
}

// newRecord draws the record of a viewer from the host's random source, process, and clock.
func (host *testHost) newRecord(root string, port, owner int, initial string) (registryRecord, error) {
	return registry.New(host.program().Entropy, registry.Params{
		Root: root, Port: port, Owner: owner, Initial: initial, PID: host.PID(), Started: host.Now(),
	})
}

func (host *testHost) writeRecord(state string, record registryRecord) error {
	return host.program().Store.Publish(state, record)
}

func (host *testHost) stageRecord(state string, record registryRecord) (string, error) {
	return host.program().Store.Stage(state, record)
}

func (host *testHost) publishRecord(state string, record registryRecord, temporary string) error {
	return host.program().Store.Commit(state, record, temporary)
}

func (host *testHost) removeRecord(state, instance string) error {
	return host.program().Store.Remove(state, instance)
}

// readRecord reads one record from the "/state" registry directory.
func (host *testHost) readRecord(instance string) (registryRecord, []byte, error) {
	return host.program().Store.Read("/state", instance)
}

func (host *testHost) listenPort() (io.Closer, int, error) {
	listener, port, err := httpapi.ListenPort(host.Listen)
	if err != nil {
		return nil, port, err
	}
	return listener, port, nil
}

func (host *testHost) resolvePath(root, name string) (string, fs.FileInfo, error) {
	return application.ResolvePath(host.program().Paths, root, name)
}

// openWorkspace opens a workspace on the host file system.
func (host *testHost) openWorkspace(name string) (*fsworkspace.Rooted, error) {
	return fsworkspace.NewOpener(fsworkspace.System()).Open(name)
}

// viewer is one served workspace: its record, its workspace capability, and how it stops.
type viewer struct {
	root   string
	files  workspaceFiles
	record registryRecord
	stop   func()
	host   *testHost
}

func (view *viewer) browser() *application.Browser {
	p := view.host.program()
	return application.NewBrowser(view.root, view.files, application.BrowseDeps{
		Paths: p.Paths, Render: p.Render, Clock: p.Clock, Diag: p.Diag,
	})
}

func (view *viewer) watcher() *application.Watcher {
	p := view.host.program()
	return application.NewWatcher(view.browser(), application.WatchDeps{
		Subscribe: func() (*application.Subscription, error) { return view.host.Subscription() }, Clock: p.Clock, Diag: p.Diag,
	})
}

func (view *viewer) handler() *httpapi.Handler {
	return httpapi.NewHandler(application.Session{
		Record: view.record, Browser: view.browser(), Watcher: view.watcher(), Stop: view.stop,
	}, view.host.program().Handler)
}

func (view *viewer) ServeHTTP(w http.ResponseWriter, r *http.Request) { view.handler().ServeHTTP(w, r) }

func (view *viewer) events(w http.ResponseWriter, r *http.Request) { view.handler().Events(w, r) }

func (view *viewer) syntaxCSS(w http.ResponseWriter, r *http.Request) { view.handler().SyntaxCSS(w, r) }

func (view *viewer) canonicalFileParent(name string) string {
	return view.watcher().CanonicalFileParent(name)
}

func (view *viewer) watchPaths(dirs []string, selected string) []string {
	return view.watcher().WatchPaths(dirs, selected)
}

// searchWorkspace walks the workspace within limits on a clock that reads now.
func (view *viewer) searchWorkspace(ctx context.Context, query string, limits search.Limits, now func() time.Time) ([]search.Entry, bool) {
	p := view.host.program()
	return application.NewBrowser(view.root, view.files, application.BrowseDeps{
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
