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
	h := newTestHost(t)
	v := unitViewer(t, h)
	for _, n := range []string{"README.md", "assets/missing.png", "docs/missing/sub/file.md"} {
		if p := v.canonicalFileParent(n); p == "" {
			t.Fatal(n)
		}
	}
	dirs := v.watchPaths([]string{"docs", "missing", "z.txt"}, "README.md")
	if strings.Join(dirs, ",") != "/workspace,/workspace/assets,/workspace/docs" {
		t.Fatal(dirs)
	}
	if got := v.watchPaths(nil, "missing.md"); len(got) != 1 {
		t.Fatal(got)
	}
	h.ReadFile = func(string) ([]byte, error) { return nil, errBoundary }
	v.watchPaths(nil, "README.md")
	h.Eval = func(string) (string, error) { return "", errBoundary }
	if p := v.canonicalFileParent("x"); p != "" {
		t.Fatal(p)
	}
	h.Eval = func(string) (string, error) { return "/outside", nil }
	if p := v.canonicalFileParent("x"); p != "" {
		t.Fatal(p)
	}
	h.Eval = func(s string) (string, error) { return s, nil }
	h.Rel = func(string, string) (string, error) { return "", errBoundary }
	if p := v.canonicalFileParent("x"); p != "" {
		t.Fatal(p)
	}
	v.watchPaths([]string{"docs"}, "x")
	h.Rel = filepath.Rel
	h.Lstat = func(string) (fs.FileInfo, error) { return nil, errBoundary }
	if p := v.canonicalFileParent("x"); p != "" {
		t.Fatal(p)
	}
	h.Lstat = func(string) (fs.FileInfo, error) {
		info, e := fs.Stat(fstest.MapFS{"x": {}}, "x")
		return modeInfo{FileInfo: info, mode: fs.ModeSymlink}, e
	}
	h.Readlink = func(string) (string, error) { return "", errBoundary }
	if p := v.canonicalFileParent("x"); p != "" {
		t.Fatal(p)
	}
	for _, link := range []string{"/workspace/other", "other"} {
		h.Readlink = func(string) (string, error) { return link, nil }
		if p := v.canonicalFileParent("x"); p != "" {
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
func (w *streamResponse) Write(b []byte) (int, error) {
	w.writes++
	if w.onWrite != nil {
		w.onWrite(w.writes)
	}
	if w.errAt == w.writes {
		return 0, errBoundary
	}
	return len(b), nil
}
func (w *streamResponse) Flush() { w.flushes++ }
func fakeSubscription(t *testing.T, h *testHost) (chan struct{}, chan error, *watchSubscription) {
	t.Helper()
	events := make(chan struct{}, 8)
	errs := make(chan error, 8)
	paths := []string{}
	sub := &watchSubscription{Events: events, Errors: errs, Add: func(s string) error { paths = append(paths, s); return nil }, Close: func() error { return nil }, List: func() []string { return paths }}
	h.Subscription = func() (*watchSubscription, error) { return sub, nil }
	h.SameFile = func(a, b fs.FileInfo) bool { return a.Name() == b.Name() }
	return events, errs, sub
}
func TestWatchFactoryAndRefusals(t *testing.T) {
	h := newTestHost(t)
	v := unitViewer(t, h)
	for _, route := range []string{"api/events?dirs=bad", "api/events?dirs=" + strings.Repeat("a", 32769), "api/events?dirs=[]&path=/absolute"} {
		unitResponse(t, v, "GET", route, 400)
	}
	tooMany := "[" + strings.Repeat(`"",`, 256) + `""]`
	unitResponse(t, v, "GET", "api/events?dirs="+url.QueryEscape(tooMany), 400)
	fakeSubscription(t, h)
	w := &failingResponse{}
	v.events(w, unitRequest(v, "GET", "api/events?dirs=[]"))
	h.Subscription = func() (*watchSubscription, error) { return nil, errBoundary }
	unitResponse(t, v, "GET", "api/events?dirs=[]", 503)
	_, _, sub := fakeSubscription(t, h)
	sub.Add = func(string) error { return errBoundary }
	sub.Close = func() error { return errBoundary }
	unitResponse(t, v, "GET", "api/events?dirs=[]", 503)
	h.Stat = func(string) (fs.FileInfo, error) { return nil, errBoundary }
	unitResponse(t, v, "GET", "api/events?dirs=[]", 503)
}
func TestWatchStreamCancellationFailuresAndKeepalive(t *testing.T) {
	h := newTestHost(t)
	v := unitViewer(t, h)
	for _, mode := range []string{"cancel", "events-closed", "errors-closed", "error", "initial-write", "change-write", "keepalive", "keepalive-write", "reconcile-error", "same-paths", "replace-close"} {
		t.Run(mode, func(t *testing.T) {
			saved := h.Host
			t.Cleanup(func() { h.Host = saved })
			events, errs, sub := fakeSubscription(t, h)
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			r := unitRequest(v, "GET", "api/events?dirs=[]").WithContext(ctx)
			w := &streamResponse{}
			switch mode {
			case "cancel":
				cancel()
			case "events-closed":
				close(events)
			case "errors-closed":
				close(errs)
			case "error":
				errs <- errBoundary
				sub.Close = func() error { return errBoundary }
			case "initial-write":
				w.errAt = 1
			case "keepalive", "keepalive-write":
				ticks := make(chan time.Time, 1)
				ticks <- time.Time{}
				h.Ticker = func(time.Duration) *time.Ticker { return &time.Ticker{C: ticks} }
				w.onWrite = func(n int) {
					if n == 2 {
						cancel()
					}
				}
				if mode == "keepalive-write" {
					w.errAt = 2
				}
			default:
				events <- struct{}{}
				w.onWrite = func(n int) {
					if n == 2 {
						cancel()
					}
				}
				if mode == "change-write" {
					w.errAt = 2
				}
				if mode == "reconcile-error" {
					count := 0
					original := h.Stat
					h.Stat = func(s string) (fs.FileInfo, error) {
						count++
						if count > 1 {
							return nil, errBoundary
						}
						return original(s)
					}
				}
				if mode == "replace-close" {
					h.SameFile = func(fs.FileInfo, fs.FileInfo) bool { return false }
					sub.Close = func() error { return errBoundary }
				}
			}
			v.events(w, r)
			if mode == "same-paths" && w.flushes < 2 {
				t.Fatal("no change")
			}
		})
	}
	_, errs, sub := fakeSubscription(t, h)
	errs <- errBoundary
	h.Subscription = func() (*watchSubscription, error) { return sub, nil }
	v.events(&streamResponse{errAt: 2}, httptest.NewRequest("GET", "/?dirs=%5B%5D", nil))
}

type modeInfo struct {
	fs.FileInfo
	mode fs.FileMode
}

func (i modeInfo) Mode() fs.FileMode { return i.mode }
func TestWatchPathBoundsAndDisappearingDirectory(t *testing.T) {
	h := newTestHost(t)
	files := fakeHost(t, h)
	storage, e := h.OpenRoot("/workspace")
	if e != nil {
		t.Fatal(e)
	}
	v := &viewer{h: h, root: "/workspace", files: storage}
	dirs := []string{}
	for i := 0; i < 300; i++ {
		name := fmt.Sprintf("dir-%03d", i)
		files[name] = &fstest.MapFile{Mode: fs.ModeDir | 0700}
		dirs = append(dirs, name)
	}
	if got := v.watchPaths(dirs, ""); len(got) != maxWatchPaths {
		t.Fatal(len(got))
	}
	h.Eval = func(p string) (string, error) { return p, nil }
	h.Stat = func(string) (fs.FileInfo, error) { return fs.Stat(fstest.MapFS{"x": {Mode: fs.ModeDir}}, "x") }
	v.watchPaths(nil, "../../../outside/file")
	h.Stat = func(string) (fs.FileInfo, error) { return nil, os.ErrNotExist }
	events, _, sub := fakeSubscription(t, h)
	close(events)
	v.events(&streamResponse{}, unitRequest(v, "GET", "api/events?dirs=[]"))
	sub.List = func() []string { return nil }
}
func TestWatchListChangedResubscribes(t *testing.T) {
	h := newTestHost(t)
	v := unitViewer(t, h)
	events, _, sub := fakeSubscription(t, h)
	sub.List = func() []string { return nil }
	events <- struct{}{}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	w := &streamResponse{onWrite: func(n int) {
		if n == 2 {
			cancel()
		}
	}}
	v.events(w, unitRequest(v, "GET", "api/events?dirs=[]").WithContext(ctx))
}

func TestWatchStreamDrainsInitialTimerThatAlreadyFired(t *testing.T) {
	h := newTestHost(t)
	v := unitViewer(t, h)
	fakeSubscription(t, h)
	saved := h.Host
	t.Cleanup(func() { h.Host = saved })
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	fired := make(chan time.Time, 1)
	fired <- time.Time{}
	h.NewTimer = func(time.Duration) *watchTimer {
		return &watchTimer{
			C: fired,
			Stop: func() bool {
				cancel()
				return false
			},
			Reset: func(time.Duration) bool { return false },
		}
	}
	v.events(&streamResponse{}, unitRequest(v, "GET", "api/events?dirs=[]").WithContext(ctx))
	if len(fired) != 0 {
		t.Fatal("initial timer that had already fired was not drained")
	}
}
