package main

import (
	"context"
	"crypto/rand"
	"io"
	"io/fs"
	"log"
	"mime"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"syscall"
	"time"

	"github.com/wahidyankf/media-glance/internal/adapters/out/clock"
	"github.com/wahidyankf/media-glance/internal/adapters/out/fswatch"
	"github.com/wahidyankf/media-glance/internal/adapters/out/ownerpipe"
	"github.com/wahidyankf/media-glance/internal/adapters/out/process"
	"github.com/wahidyankf/media-glance/internal/adapters/out/render"
	"github.com/wahidyankf/media-glance/internal/adapters/out/viewerclient"
	"github.com/wahidyankf/media-glance/internal/application"
)

// Platform operations live at the boundary so decisions and failure paths can
// be verified without acquiring a process, socket, or filesystem resource.
var host = struct {
	openRoot     func(string) (workspaceFiles, error)
	markdown     func([]byte, string) (string, []string, error)
	server       func(http.Handler) serverLifecycle
	sameFile     func(fs.FileInfo, fs.FileInfo) bool
	subscription func() (*watchSubscription, error)
	eval         func(string) (string, error)
	rel          func(string, string) (string, error)
	stat         func(string) (fs.FileInfo, error)
	lstat        func(string) (fs.FileInfo, error)
	readFile     func(string) ([]byte, error)
	readDir      func(string) ([]os.DirEntry, error)
	readlink     func(string) (string, error)
	mkdir        func(string, fs.FileMode) error
	chmod        func(string, fs.FileMode) error
	remove       func(string) error
	link         func(string, string) error
	open         func(string) (io.ReadSeekCloser, error)
	temp         func(string, string) (temporaryFile, error)
	random       func([]byte) (int, error)
	now          func() time.Time
	pid          func() int
	kill         func(int, syscall.Signal) error
	listen       func(string, string) (net.Listener, error)
	request      func(*http.Request, time.Duration) (*http.Response, error)
	exit         func(int)
	notify       func(context.Context, ...os.Signal) (context.Context, context.CancelFunc)
	ticker       func(time.Duration) *time.Ticker
	dup          func(int) (int, error)
	nonblock     func(int, bool) error
	closeFD      func(int) error
	closeExec    func(int)
	closeFile    func(io.Closer) error
	newFile      func(uintptr, string) io.ReadCloser
	after        func(time.Duration, func()) *time.Timer
	newTimer     func(time.Duration) *watchTimer
	mimeType     func(string) string
	stderr       *log.Logger
	args         []string
	stdin        io.ReadCloser
	stdout       io.Writer
}{
	openRoot: openWorkspace, markdown: render.RenderMarkdown, server: func(handler http.Handler) serverLifecycle {
		return &http.Server{Handler: handler, ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 30 * time.Second, MaxHeaderBytes: 16 * 1024}
	},
	sameFile: os.SameFile, subscription: fswatch.New(fswatch.System()).Subscribe,
	eval: filepath.EvalSymlinks, rel: filepath.Rel, stat: os.Stat, lstat: os.Lstat,
	readFile: os.ReadFile, readDir: os.ReadDir, readlink: os.Readlink,
	mkdir: os.MkdirAll, chmod: os.Chmod, remove: os.Remove, link: os.Link,
	open:   func(name string) (io.ReadSeekCloser, error) { return rawOpen(name) },
	temp:   func(dir, pattern string) (temporaryFile, error) { return rawTemp(dir, pattern) },
	random: rand.Read, now: systemClock.Now, pid: systemProcess.PID, kill: systemProcess.Kill, listen: net.Listen,
	request: viewerclient.System().Request, exit: os.Exit, after: systemClock.AfterFunc, notify: systemProcess.Notify, ticker: systemClock.NewTicker,
	dup: systemPipe.Dup, nonblock: systemPipe.SetNonblock, closeFD: systemPipe.CloseFD, closeExec: systemPipe.CloseOnExec, closeFile: systemPipe.CloseFile,
	newFile:  systemPipe.NewFile,
	mimeType: mime.TypeByExtension, stderr: log.New(os.Stderr, "", 0),
	newTimer: newWatchTimer, args: os.Args[1:], stdin: os.Stdin, stdout: os.Stdout,
}

type temporaryFile interface {
	io.WriteCloser
	Name() string
}

var (
	systemClock   = clock.System()
	systemProcess = process.System()
	systemPipe    = ownerpipe.System()
)

// watchTimer is the part of a time.Timer that a watch stream uses, so a test
// decides when a debounce fires instead of waiting on the wall clock.
type watchTimer = application.Timer

func newWatchTimer(d time.Duration) *watchTimer {
	return clock.New(systemClock).NewTimer(d)
}

// watchSubscription exposes only the operations owned by an SSE request.
type watchSubscription = application.Subscription

func newSubscription() (*watchSubscription, error) { return host.subscription() }

var rawOpen = os.Open
var rawTemp = os.CreateTemp

type serverLifecycle interface {
	Serve(net.Listener) error
	Close() error
}

// hostPaths is the Paths port over the host's path operations.
type hostPaths struct{}

func (hostPaths) EvalSymlinks(path string) (string, error) { return host.eval(path) }
func (hostPaths) Rel(base, target string) (string, error)  { return host.rel(base, target) }
func (hostPaths) Stat(path string) (fs.FileInfo, error)    { return host.stat(path) }
func (hostPaths) Lstat(path string) (fs.FileInfo, error)   { return host.lstat(path) }
func (hostPaths) Readlink(path string) (string, error)     { return host.readlink(path) }
func (hostPaths) SameFile(a, b fs.FileInfo) bool           { return host.sameFile(a, b) }

// hostRender is the Renderer port over the host's Markdown renderer and the syntax highlighter.
type hostRender struct{}

func (hostRender) Markdown(source []byte, document string) (string, []string, error) {
	return host.markdown(source, document)
}
func (hostRender) Highlight(name string, source []byte) (string, bool) {
	return render.HighlightFile(name, source)
}
func (hostRender) StyleSheet() ([]byte, error) { return syntaxStylesheet() }

// hostClock is the Clock port over the host's clock; now replaces the host's clock when it is set.
type hostClock struct{ now func() time.Time }

func (c hostClock) Now() time.Time {
	if c.now != nil {
		return c.now()
	}
	return host.now()
}
func (hostClock) NewTimer(d time.Duration) *application.Timer { return host.newTimer(d) }
func (hostClock) NewTicker(d time.Duration) *application.Ticker {
	ticker := host.ticker(d)
	return &application.Ticker{C: ticker.C, Stop: ticker.Stop}
}
func (hostClock) AfterFunc(d time.Duration, f func()) { host.after(d, f) }

// hostDiag is the Diagnostics port over the host's stderr logger.
type hostDiag struct{}

func (hostDiag) Report(label string, err error) { host.stderr.Println(label+":", err) }

// hostProcesses is the Processes port over the host's process operations.
type hostProcesses struct{}

func (hostProcesses) Self() int { return host.pid() }
func (hostProcesses) Alive(pid int) error {
	return process.New(process.Ops{Kill: host.kill}).Alive(pid)
}
func (hostProcesses) NotifyContext(ctx context.Context) (context.Context, context.CancelFunc) {
	return host.notify(ctx, os.Interrupt, syscall.SIGTERM)
}

func browseDeps() application.BrowseDeps {
	return application.BrowseDeps{Paths: hostPaths{}, Render: hostRender{}, Clock: hostClock{}, Diag: hostDiag{}}
}
