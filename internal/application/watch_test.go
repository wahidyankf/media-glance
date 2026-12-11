package application_test

import (
	"context"
	"io"
	"io/fs"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/wahidyankf/media-glance/internal/application"
	"github.com/wahidyankf/media-glance/internal/testkit"
)

// watchHarness is a watcher over the in-memory workspace whose subscriptions the test drives.
type watchHarness struct {
	watcher *application.Watcher
	files   *testkit.FS
	diag    *testkit.Diag
	clock   *testkit.Clock
	subs    []*application.Subscription
	events  []chan struct{}
	errs    []chan error
	fail    error
	adapt   func(*application.Subscription)
}

func newWatchHarness(t *testing.T, renderer testkit.Renderer) *watchHarness {
	t.Helper()
	browser, files, diag := newBrowserWith(t, renderer)
	harness := &watchHarness{files: files, diag: diag, clock: &testkit.Clock{Ticks: make(chan time.Time)}}
	subscribe := func() (*application.Subscription, error) {
		if harness.fail != nil {
			return nil, harness.fail
		}
		events, errs, sub := testkit.Subscription()
		if harness.adapt != nil {
			harness.adapt(sub)
		}
		harness.subs, harness.events, harness.errs = append(harness.subs, sub), append(harness.events, events), append(harness.errs, errs)
		return sub, nil
	}
	harness.watcher = application.NewWatcher(browser, application.WatchDeps{Subscribe: subscribe, Clock: harness.clock, Diag: diag})
	return harness
}

// run runs a stream and returns its signals and a channel closed when Run returns.
func run(ctx context.Context, stream *application.Stream, emitErr error) (chan application.Signal, chan struct{}) {
	signals := make(chan application.Signal, 8)
	done := make(chan struct{})
	go func() {
		defer close(done)
		stream.Run(ctx, func(signal application.Signal) error {
			signals <- signal
			return emitErr
		})
	}()
	return signals, done
}

func TestWatchRequestBounds(t *testing.T) {
	t.Parallel()

	if _, err := application.NewWatchRequest(make([]string, application.MaxWatchPaths+1), ""); kindOf(err) != application.KindInvalid {
		t.Fatalf("too many folders: %v", err)
	}
	if _, err := application.NewWatchRequest(nil, "/etc/passwd"); kindOf(err) != application.KindInvalid {
		t.Fatalf("absolute selection: %v", err)
	}
	request, err := application.NewWatchRequest([]string{"docs"}, "README.md")
	if err != nil || request.Selected != "README.md" {
		t.Fatalf("request: %+v %v", request, err)
	}
	if kindOf(application.ErrInvalidDirectories()) != application.KindInvalid {
		t.Fatal("invalid folders kind")
	}
}

func TestWatchStreamSignalsChangesKeepaliveAndFailure(t *testing.T) {
	t.Parallel()

	harness := newWatchHarness(t, testkit.Renderer{})
	stream, err := harness.watcher.Open(application.WatchRequest{Dirs: []string{"docs", "z.txt", "missing"}, Selected: "README.md"})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(stream.Close)
	want := []string{"/workspace", "/workspace/assets", "/workspace/docs"}
	if got := harness.subs[0].List(); !slices.Equal(sorted(got), want) {
		t.Fatalf("watched = %v, want %v", got, want)
	}
	signals, done := run(context.Background(), stream, nil)
	harness.events[0] <- struct{}{}
	if signal := <-signals; signal.Kind != application.SignalChange || signal.Version != 1 {
		t.Fatalf("change signal: %+v", signal)
	}
	harness.clock.Ticks <- time.Time{}
	if signal := <-signals; signal.Kind != application.SignalAlive {
		t.Fatalf("alive signal: %+v", signal)
	}
	harness.errs[0] <- testkit.ErrBoundary
	if signal := <-signals; signal.Kind != application.SignalFailure {
		t.Fatalf("failure signal: %+v", signal)
	}
	<-done
	if !slices.Contains(harness.diag.Lines, "watch events: injected boundary failure") {
		t.Fatalf("failure report: %q", harness.diag.Lines)
	}
}

func TestWatchStreamEndsWithItsSources(t *testing.T) {
	t.Parallel()

	cases := map[string]func(h *watchHarness, cancel context.CancelFunc){
		"cancelled":     func(_ *watchHarness, cancel context.CancelFunc) { cancel() },
		"events closed": func(h *watchHarness, _ context.CancelFunc) { close(h.events[0]) },
		"errors closed": func(h *watchHarness, _ context.CancelFunc) { close(h.errs[0]) },
		"change refused": func(h *watchHarness, _ context.CancelFunc) {
			h.events[0] <- struct{}{}
		},
		"alive refused": func(h *watchHarness, _ context.CancelFunc) { h.clock.Ticks <- time.Time{} },
		"failure refused": func(h *watchHarness, _ context.CancelFunc) {
			h.errs[0] <- testkit.ErrBoundary
		},
	}
	for name, end := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			harness := newWatchHarness(t, testkit.Renderer{})
			stream, err := harness.watcher.Open(application.WatchRequest{Dirs: nil, Selected: ""})
			if err != nil {
				t.Fatal(err)
			}
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			_, done := run(ctx, stream, testkit.ErrBoundary)
			end(harness, cancel)
			<-done
			stream.Close()
			stream.Close()
		})
	}
}

func TestWatchStreamResubscribesWhenFoldersChange(t *testing.T) {
	t.Parallel()

	harness := newWatchHarness(t, testkit.Renderer{})
	stream, err := harness.watcher.Open(application.WatchRequest{Dirs: []string{"docs"}, Selected: ""})
	if err != nil {
		t.Fatal(err)
	}
	signals, done := run(context.Background(), stream, nil)
	harness.files.SameFile = func(_, _ fs.FileInfo) bool { return false }
	harness.events[0] <- struct{}{}
	if signal := <-signals; signal.Kind != application.SignalChange {
		t.Fatalf("change signal: %+v", signal)
	}
	if len(harness.subs) != 2 {
		t.Fatalf("subscriptions = %d, want a replacement", len(harness.subs))
	}
	harness.fail = testkit.ErrBoundary
	harness.events[1] <- struct{}{}
	if signal := <-signals; signal.Kind != application.SignalFailure {
		t.Fatalf("failure signal: %+v", signal)
	}
	<-done
	if !slices.Contains(harness.diag.Lines, "watch events: create watcher: injected boundary failure") {
		t.Fatalf("reports: %q", harness.diag.Lines)
	}
}

func TestWatchOpenFailures(t *testing.T) {
	t.Parallel()

	harness := newWatchHarness(t, testkit.Renderer{})
	harness.fail = testkit.ErrBoundary
	if _, err := harness.watcher.Open(application.WatchRequest{Dirs: nil, Selected: ""}); kindOf(err) != application.KindUnavailable {
		t.Fatalf("subscribe failure: %v", err)
	}
	harness.fail = nil
	harness.adapt = func(sub *application.Subscription) {
		sub.Add = func(string) error { return testkit.ErrBoundary }
		sub.Close = func() error { return testkit.ErrBoundary }
	}
	if _, err := harness.watcher.Open(application.WatchRequest{Dirs: nil, Selected: ""}); kindOf(err) != application.KindUnavailable {
		t.Fatalf("add failure: %v", err)
	}
	want := []string{
		"watch setup: create watcher: injected boundary failure",
		"replacement watcher close: injected boundary failure",
		"watch setup: subscribe watch directory: injected boundary failure",
	}
	if !slices.Equal(harness.diag.Lines, want) {
		t.Fatalf("reports = %q", harness.diag.Lines)
	}
	harness.diag.Lines = nil
	harness.files.Stat = func(name string) (fs.FileInfo, error) {
		if name == testkit.Root {
			return nil, testkit.ErrBoundary
		}
		return testkit.NewFS().Stat(name)
	}
	if _, err := harness.watcher.Open(application.WatchRequest{Dirs: nil, Selected: ""}); kindOf(err) != application.KindUnavailable {
		t.Fatalf("stat failure: %v", err)
	}
}

func TestWatchStreamReportsCloseFailures(t *testing.T) {
	t.Parallel()

	harness := newWatchHarness(t, testkit.Renderer{})
	harness.adapt = func(sub *application.Subscription) { sub.Close = func() error { return testkit.ErrBoundary } }
	stream, err := harness.watcher.Open(application.WatchRequest{Dirs: []string{"docs"}, Selected: ""})
	if err != nil {
		t.Fatal(err)
	}
	signals, done := run(context.Background(), stream, nil)
	harness.files.SameFile = func(_, _ fs.FileInfo) bool { return false }
	harness.events[0] <- struct{}{}
	if signal := <-signals; signal.Kind != application.SignalFailure {
		t.Fatalf("replace failure signal: %+v", signal)
	}
	<-done
	stream.Close()
	want := []string{"watch events: replace watcher: injected boundary failure", "watcher close: injected boundary failure"}
	if !slices.Equal(harness.diag.Lines, want) {
		t.Fatalf("reports = %q", harness.diag.Lines)
	}
}

func TestWatchStreamSkipsVanishedFoldersAndCountsWatches(t *testing.T) {
	t.Parallel()

	harness := newWatchHarness(t, testkit.Renderer{})
	stat := harness.files.Stat
	harness.files.Stat = func(name string) (fs.FileInfo, error) {
		if name == testkit.Root {
			return nil, fs.ErrNotExist
		}
		return stat(name)
	}
	vanished, err := harness.watcher.Open(application.WatchRequest{Dirs: nil, Selected: ""})
	if err != nil || len(harness.subs[0].List()) != 0 {
		t.Fatalf("vanished root: %v %v", err, harness.subs[0].List())
	}
	vanished.Close()
	harness.files.Stat = stat
	stream, err := harness.watcher.Open(application.WatchRequest{Dirs: []string{"docs"}, Selected: ""})
	if err != nil {
		t.Fatal(err)
	}
	signals, done := run(context.Background(), stream, nil)
	harness.subs[1].List = func() []string { return nil }
	harness.events[1] <- struct{}{}
	<-signals
	if len(harness.subs) != 3 {
		t.Fatalf("subscriptions = %d", len(harness.subs))
	}
	harness.errs[2] <- testkit.ErrBoundary
	<-signals
	<-done
}

func TestWatchStreamRestartsTheDebounceOnEachEvent(t *testing.T) {
	t.Parallel()

	harness := newWatchHarness(t, testkit.Renderer{})
	fired := make(chan time.Time, 1)
	fired <- time.Time{}
	stops := []bool{false, true, false}
	resets := make(chan struct{}, 4)
	harness.clock.Timers = func(time.Duration) *application.Timer {
		return &application.Timer{
			C: fired,
			Stop: func() bool {
				if len(stops) == 0 {
					return true
				}
				stop := stops[0]
				stops = stops[1:]
				return stop
			},
			Reset: func(time.Duration) bool {
				resets <- struct{}{}
				return true
			},
		}
	}
	stream, err := harness.watcher.Open(application.WatchRequest{Dirs: nil, Selected: ""})
	if err != nil {
		t.Fatal(err)
	}
	signals, done := run(context.Background(), stream, testkit.ErrBoundary)
	harness.events[0] <- struct{}{}
	<-resets
	harness.events[0] <- struct{}{}
	<-resets
	fired <- time.Time{}
	if signal := <-signals; signal.Kind != application.SignalChange || signal.Version != 1 {
		t.Fatalf("change signal: %+v", signal)
	}
	<-done
}

func TestCanonicalFileParentFollowsLinksWithinTheWorkspace(t *testing.T) {
	t.Parallel()

	harness := newWatchHarness(t, testkit.Renderer{})
	files := harness.files
	links := map[string]string{
		"/workspace/rel.md": "docs/a.md", "/workspace/abs.md": "/workspace/assets/x.png",
		"/workspace/loop.md": "loop.md", "/workspace/broken.md": "",
	}
	lstat := files.Lstat
	files.Lstat = func(name string) (fs.FileInfo, error) {
		if _, ok := links[name]; ok {
			return linkInfo{}, nil
		}
		if name == "/workspace/denied.md" {
			return nil, testkit.ErrBoundary
		}
		return lstat(name)
	}
	files.Readlink = func(name string) (string, error) {
		if links[name] == "" {
			return "", testkit.ErrBoundary
		}
		return links[name], nil
	}
	cases := map[string]string{
		"z.txt": "/workspace", "new.md": "/workspace", "gone/deeper/x.md": "/workspace", "rel.md": "/workspace/docs",
		"abs.md": "/workspace/assets", "loop.md": "", "broken.md": "", "denied.md": "",
	}
	for name, want := range cases {
		if got := harness.watcher.CanonicalFileParent(name); got != want {
			t.Errorf("CanonicalFileParent(%q) = %q, want %q", name, got, want)
		}
	}
	files.Eval = func(string) (string, error) { return "", fs.ErrNotExist }
	if got := harness.watcher.CanonicalFileParent("x.md"); got != "" {
		t.Fatalf("unresolvable parent = %q", got)
	}
	files.Eval = func(string) (string, error) { return "/elsewhere", nil }
	if got := harness.watcher.CanonicalFileParent("x.md"); got != "" {
		t.Fatalf("escaping parent = %q", got)
	}
}

func TestWatchPathsFollowSelectedDocumentAssets(t *testing.T) {
	t.Parallel()

	harness := newWatchHarness(t, testkit.Renderer{})
	harness.files.Files["docs/page.md"] = fstestAsset()
	if got := harness.watcher.WatchPaths(nil, "docs/page.md"); !slices.Equal(got, []string{"/workspace", "/workspace/assets", "/workspace/docs"}) {
		t.Fatalf("asset folders = %v", got)
	}
	if got := harness.watcher.WatchPaths(nil, "big.txt"); !slices.Equal(got, []string{"/workspace"}) {
		t.Fatalf("big file folders = %v", got)
	}
	failing := newWatchHarness(t, testkit.Renderer{MarkdownErr: testkit.ErrBoundary})
	if got := failing.watcher.WatchPaths(nil, "README.md"); !slices.Equal(got, []string{"/workspace"}) {
		t.Fatalf("unrendered folders = %v", got)
	}
	failing.files.Open = func(string) (io.ReadSeekCloser, error) { return nil, testkit.ErrBoundary }
	if got := failing.watcher.WatchPaths(nil, "README.md"); !slices.Equal(got, []string{"/workspace"}) {
		t.Fatalf("unreadable folders = %v", got)
	}
	many := make([]string, 0, application.MaxWatchPaths+1)
	for i := range application.MaxWatchPaths + 1 {
		name := "d" + strings.Repeat("x", i)
		harness.files.Files[name] = fstestDir()
		many = append(many, name)
	}
	if got := harness.watcher.WatchPaths(many, ""); len(got) != application.MaxWatchPaths {
		t.Fatalf("bounded folders = %d", len(got))
	}
	calls := 0
	harness.files.Rel = func(base, target string) (string, error) {
		calls++
		if calls == 3 {
			return "", testkit.ErrBoundary
		}
		return testkit.NewFS().Rel(base, target)
	}
	if got := harness.watcher.WatchPaths([]string{"docs"}, ""); !slices.Equal(got, []string{"/workspace"}) {
		t.Fatalf("unrelatable folders = %v", got)
	}
}

func sorted(values []string) []string {
	values = slices.Clone(values)
	slices.Sort(values)
	return values
}

// linkInfo describes a symbolic link.
type linkInfo struct{ fs.FileInfo }

func (linkInfo) Mode() fs.FileMode { return fs.ModeSymlink }
