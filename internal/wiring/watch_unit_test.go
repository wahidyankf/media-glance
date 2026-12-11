package wiring_test

import (
	"context"
	"fmt"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"
)

func TestCanonicalParentsAndWatchPaths(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	for _, n := range []string{"README.md", "assets/missing.png", "docs/missing/sub/file.md"} {
		if p := view.canonicalFileParent(n); p == "" {
			t.Fatal(n)
		}
	}
	dirs := view.watchPaths([]string{"docs", "missing", "z.txt"}, "README.md")
	if strings.Join(dirs, ",") != "/workspace,/workspace/assets,/workspace/docs" {
		t.Fatal(dirs)
	}
	if got := view.watchPaths(nil, "missing.md"); len(got) != 1 {
		t.Fatal(got)
	}
	host.ReadFile = func(string) ([]byte, error) { return nil, errBoundary }
	view.watchPaths(nil, "README.md")
	checkCanonicalParentFailures(t, host, view)
}

// checkCanonicalParentFailures checks that a file whose parent cannot be resolved, escapes, cannot be made
// relative, cannot be described, or links in a loop has no canonical parent.
func checkCanonicalParentFailures(t *testing.T, host *testHost, view *viewer) {
	t.Helper()
	host.Eval = func(string) (string, error) { return "", errBoundary }
	if p := view.canonicalFileParent("x"); p != "" {
		t.Fatal(p)
	}
	host.Eval = func(string) (string, error) { return "/outside", nil }
	if p := view.canonicalFileParent("x"); p != "" {
		t.Fatal(p)
	}
	host.Eval = func(s string) (string, error) { return s, nil }
	host.Rel = func(string, string) (string, error) { return "", errBoundary }
	if p := view.canonicalFileParent("x"); p != "" {
		t.Fatal(p)
	}
	view.watchPaths([]string{"docs"}, "x")
	host.Rel = filepath.Rel
	host.Lstat = func(string) (fs.FileInfo, error) { return nil, errBoundary }
	if p := view.canonicalFileParent("x"); p != "" {
		t.Fatal(p)
	}
	host.Lstat = func(string) (fs.FileInfo, error) {
		info, e := fs.Stat(fstest.MapFS{"x": {}}, "x")
		return modeInfo{FileInfo: info, mode: fs.ModeSymlink}, e
	}
	host.Readlink = func(string) (string, error) { return "", errBoundary }
	if p := view.canonicalFileParent("x"); p != "" {
		t.Fatal(p)
	}
	for _, link := range []string{"/workspace/other", "other"} {
		host.Readlink = func(string) (string, error) { return link, nil }
		if p := view.canonicalFileParent("x"); p != "" {
			t.Fatal("loop should stop", p)
		}
	}
}

type streamResponse struct {
	header  http.Header
	writes  int
	errAt   int
	onWrite func(int)
	flushes int
	code    int
}

func (w *streamResponse) Header() http.Header {
	if w.header == nil {
		w.header = http.Header{}
	}
	return w.header
}
func (w *streamResponse) WriteHeader(c int) { w.code = c }
func (w *streamResponse) Write(data []byte) (int, error) {
	w.writes++
	if w.onWrite != nil {
		w.onWrite(w.writes)
	}
	if w.errAt == w.writes {
		return 0, errBoundary
	}
	return len(data), nil
}
func (w *streamResponse) Flush() { w.flushes++ }
func fakeSubscription(t *testing.T, host *testHost) (chan struct{}, chan error, *watchSubscription) {
	t.Helper()
	events := make(chan struct{}, 8)
	errs := make(chan error, 8)
	paths := []string{}
	sub := &watchSubscription{Events: events, Errors: errs, Add: func(s string) error { paths = append(paths, s); return nil }, Close: func() error { return nil }, List: func() []string { return paths }}
	host.Subscription = func() (*watchSubscription, error) { return sub, nil }
	host.SameFile = func(a, b fs.FileInfo) bool { return a.Name() == b.Name() }
	return events, errs, sub
}

func TestWatchFactoryAndRefusals(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	for _, route := range []string{"api/events?dirs=bad", "api/events?dirs=" + strings.Repeat("a", 32769), "api/events?dirs=[]&path=/absolute"} {
		unitResponse(t, view, "GET", route, 400)
	}
	tooMany := "[" + strings.Repeat(`"",`, 256) + `""]`
	unitResponse(t, view, "GET", "api/events?dirs="+url.QueryEscape(tooMany), 400)
	fakeSubscription(t, host)
	w := &failingResponse{}
	view.events(w, unitRequest(view, "GET", "api/events?dirs=[]"))
	host.Subscription = func() (*watchSubscription, error) { return nil, errBoundary }
	unitResponse(t, view, "GET", "api/events?dirs=[]", 503)
	_, _, sub := fakeSubscription(t, host)
	sub.Add = func(string) error { return errBoundary }
	sub.Close = func() error { return errBoundary }
	unitResponse(t, view, "GET", "api/events?dirs=[]", 503)
	host.Stat = func(string) (fs.FileInfo, error) { return nil, errBoundary }
	unitResponse(t, view, "GET", "api/events?dirs=[]", 503)
}

func TestWatchStreamCancellationFailuresAndKeepalive(t *testing.T) {
	t.Parallel()

	setups := watchStreamSetups()
	for _, mode := range []string{"cancel", "events-closed", "errors-closed", "error", "initial-write", "change-write", "keepalive", "keepalive-write", "reconcile-error", "same-paths", "replace-close"} {
		t.Run(mode, func(t *testing.T) {
			t.Parallel()

			host := newTestHost(t)
			view := unitViewer(t, host)
			saved := host.Host
			t.Cleanup(func() { host.Host = saved })
			events, errs, sub := fakeSubscription(t, host)
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			r := unitRequest(view, "GET", "api/events?dirs=[]").WithContext(ctx)
			stream := &watchStreamRun{
				host: host, events: events, errs: errs, sub: sub, cancel: cancel, response: &streamResponse{},
			}
			setup, ok := setups[mode]
			if !ok {
				setup = changeSetup(mode)
			}
			setup(stream)
			view.events(stream.response, r)
			if mode == "same-paths" && stream.response.flushes < 2 {
				t.Fatal("no change")
			}
		})
	}
	host := newTestHost(t)
	view := unitViewer(t, host)
	_, errs, sub := fakeSubscription(t, host)
	errs <- errBoundary
	host.Subscription = func() (*watchSubscription, error) { return sub, nil }
	view.events(&streamResponse{errAt: 2}, httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/?dirs=%5B%5D", nil))
}

// watchStreamRun is one stream run: its host, its fake subscription, how to end it, and its response.
type watchStreamRun struct {
	host     *testHost
	events   chan struct{}
	errs     chan error
	sub      *watchSubscription
	cancel   context.CancelFunc
	response *streamResponse
}

// cancelAfterSecondWrite ends the stream once the response has been written twice.
func (s *watchStreamRun) cancelAfterSecondWrite() {
	s.response.onWrite = func(n int) {
		if n == 2 {
			s.cancel()
		}
	}
}

// watchStreamSetups returns how each mode that is not a change mode prepares its run.
func watchStreamSetups() map[string]func(*watchStreamRun) {
	keepalive := func(stream *watchStreamRun) {
		ticks := make(chan time.Time, 1)
		ticks <- time.Time{}
		stream.host.Ticker = func(time.Duration) *time.Ticker { return &time.Ticker{C: ticks} }
		stream.cancelAfterSecondWrite()
	}
	return map[string]func(*watchStreamRun){
		"cancel":        func(stream *watchStreamRun) { stream.cancel() },
		"events-closed": func(stream *watchStreamRun) { close(stream.events) },
		"errors-closed": func(stream *watchStreamRun) { close(stream.errs) },
		"error": func(stream *watchStreamRun) {
			stream.errs <- errBoundary
			stream.sub.Close = func() error { return errBoundary }
		},
		"initial-write": func(stream *watchStreamRun) { stream.response.errAt = 1 },
		"keepalive":     keepalive,
		"keepalive-write": func(stream *watchStreamRun) {
			keepalive(stream)
			stream.response.errAt = 2
		},
	}
}

// changeSetup returns how a change mode prepares its run: one event, then the mode's failure, if any.
func changeSetup(mode string) func(*watchStreamRun) {
	return func(stream *watchStreamRun) {
		stream.events <- struct{}{}
		stream.cancelAfterSecondWrite()
		switch mode {
		case "change-write":
			stream.response.errAt = 2
		case "reconcile-error":
			count := 0
			original := stream.host.Stat
			stream.host.Stat = func(s string) (fs.FileInfo, error) {
				count++
				if count > 1 {
					return nil, errBoundary
				}
				return original(s)
			}
		case "replace-close":
			stream.host.SameFile = func(fs.FileInfo, fs.FileInfo) bool { return false }
			stream.sub.Close = func() error { return errBoundary }
		}
	}
}

type modeInfo struct {
	fs.FileInfo

	mode fs.FileMode
}

func (i modeInfo) Mode() fs.FileMode { return i.mode }
func TestWatchPathBoundsAndDisappearingDirectory(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	files := fakeHost(t, host)
	storage, e := host.OpenRoot("/workspace")
	if e != nil {
		t.Fatal(e)
	}
	view := &viewer{host: host, root: "/workspace", files: storage}
	dirs := make([]string, 0, 300)
	for i := range 300 {
		name := fmt.Sprintf("dir-%03d", i)
		files[name] = &fstest.MapFile{Mode: fs.ModeDir | 0o700}
		dirs = append(dirs, name)
	}
	if got := view.watchPaths(dirs, ""); len(got) != maxWatchPaths {
		t.Fatal(len(got))
	}
	host.Eval = func(p string) (string, error) { return p, nil }
	host.Stat = func(string) (fs.FileInfo, error) { return fs.Stat(fstest.MapFS{"x": {Mode: fs.ModeDir}}, "x") }
	view.watchPaths(nil, "../../../outside/file")
	host.Stat = func(string) (fs.FileInfo, error) { return nil, os.ErrNotExist }
	events, _, sub := fakeSubscription(t, host)
	close(events)
	view.events(&streamResponse{}, unitRequest(view, "GET", "api/events?dirs=[]"))
	sub.List = func() []string { return nil }
}

func TestWatchListChangedResubscribes(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	events, _, sub := fakeSubscription(t, host)
	sub.List = func() []string { return nil }
	events <- struct{}{}
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	w := &streamResponse{onWrite: func(n int) {
		if n == 2 {
			cancel()
		}
	}}
	view.events(w, unitRequest(view, "GET", "api/events?dirs=[]").WithContext(ctx))
}

func TestWatchStreamDrainsInitialTimerThatAlreadyFired(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	fakeSubscription(t, host)
	saved := host.Host
	t.Cleanup(func() { host.Host = saved })
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	fired := make(chan time.Time, 1)
	fired <- time.Time{}
	host.NewTimer = func(time.Duration) *watchTimer {
		return &watchTimer{
			C: fired,
			Stop: func() bool {
				cancel()
				return false
			},
			Reset: func(time.Duration) bool { return false },
		}
	}
	view.events(&streamResponse{}, unitRequest(view, "GET", "api/events?dirs=[]").WithContext(ctx))
	if len(fired) != 0 {
		t.Fatal("initial timer that had already fired was not drained")
	}
}
