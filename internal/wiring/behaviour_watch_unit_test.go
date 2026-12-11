package wiring_test

import (
	"context"
	"encoding/json"
	"fmt"
	"io/fs"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/fsnotify/fsnotify"
)

// behaviourWatchWriter records what a watch stream writes and runs a hook after each write.
type behaviourWatchWriter struct {
	header  http.Header
	body    strings.Builder
	writes  int
	onWrite func(n int, stop func())
	cancel  func()
}

func (w *behaviourWatchWriter) Header() http.Header {
	if w.header == nil {
		w.header = http.Header{}
	}
	return w.header
}
func (w *behaviourWatchWriter) WriteHeader(int) {}
func (w *behaviourWatchWriter) Write(b []byte) (int, error) {
	w.writes++
	w.body.Write(b)
	if w.onWrite != nil {
		w.onWrite(w.writes, w.cancel)
	}
	return len(b), nil
}
func (w *behaviourWatchWriter) Flush() {}

// behaviourWatchRun serves one event stream until its hook cancels it, and returns what the stream wrote.
func behaviourWatchRun(t *testing.T, v *viewer, route string, onWrite func(n int, stop func())) string {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	w := &behaviourWatchWriter{onWrite: onWrite, cancel: cancel}
	v.events(w, unitRequest(v, "GET", route).WithContext(ctx))
	return w.body.String()
}

// behaviourWatchStopAfter cancels the stream after its nth write, which is the nth change or error event.
func behaviourWatchStopAfter(n int) func(int, func()) {
	return func(written int, stop func()) {
		if written == n {
			stop()
		}
	}
}

// behaviourWatchHas reports whether a watched folder list names the wanted folder.
func behaviourWatchHas(list []string, want string) bool {
	for _, name := range list {
		if name == want {
			return true
		}
	}
	return false
}

// behaviourWatchSub is a subscription whose events a test sends, and which records its folders.
type behaviourWatchSub struct {
	events chan struct{}
	adds   []string
	closed bool
	sub    *watchSubscription
}

func newBehaviourWatchSub() *behaviourWatchSub {
	s := &behaviourWatchSub{events: make(chan struct{}, 8)}
	s.sub = &watchSubscription{
		Events: s.events,
		Errors: make(chan error, 8),
		Add:    func(path string) error { s.adds = append(s.adds, path); return nil },
		Close:  func() error { s.closed = true; return nil },
		List:   func() []string { return s.adds },
	}
	return s
}

// @scenario specs/behaviours/file-watching.feature: A saved change in a watched folder sends a change event
func TestBehaviourWatchSavedChangeSendsChangeEvent(t *testing.T) {
	h := newTestHost(t)
	rows := []fsnotify.Event{
		{Name: "/workspace/notes.md", Op: fsnotify.Write},
		{Name: "/workspace/notes.md", Op: fsnotify.Create},
	}
	for _, row := range rows {
		v := unitViewer(t, h)
		behaviourAPIWorkspace(t, v)["notes.md"] = &fstest.MapFile{Data: []byte("# Notes\n")}
		events, _, sub := fakeSubscription(t, h)
		events <- struct{}{}
		body := behaviourWatchRun(t, v, "api/events?dirs=[]", behaviourWatchStopAfter(2))
		if !behaviourWatchHas(sub.List(), "/workspace") {
			t.Fatalf("root is not watched: %v", sub.List())
		}
		if !strings.Contains(body, "event: change\n") {
			t.Fatalf("no change event for %s: %q", row.Op, body)
		}
	}
}

// @scenario specs/behaviours/file-watching.feature: A burst of saves sends one change event 200 milliseconds after the last save
func TestBehaviourWatchBurstSendsOneChangeAfterDebounce(t *testing.T) {
	h := newTestHost(t)
	const saves = 5
	v := unitViewer(t, h)
	events, _, _ := fakeSubscription(t, h)
	for range saves {
		events <- struct{}{}
	}
	fired := make(chan time.Time, 1)
	var resets []time.Duration
	h.NewTimer = func(time.Duration) *watchTimer {
		return &watchTimer{
			C:    fired,
			Stop: func() bool { return true },
			Reset: func(d time.Duration) bool {
				resets = append(resets, d)
				if len(resets) == saves {
					fired <- time.Time{}
				}
				return true
			},
		}
	}
	body := behaviourWatchRun(t, v, "api/events?dirs=[]", behaviourWatchStopAfter(2))
	if count := strings.Count(body, "event: change\n"); count != 1 {
		t.Fatalf("%d change events for %d saves", count, saves)
	}
	if len(resets) != saves {
		t.Fatalf("timer reset %d times for %d saves", len(resets), saves)
	}
	for _, d := range resets {
		if d != 200*time.Millisecond {
			t.Fatalf("debounce window %v", d)
		}
	}
}

// @scenario specs/behaviours/file-watching.feature: A change in any folder the viewer shows sends a change event
func TestBehaviourWatchChangeInAnyShownFolderSendsChangeEvent(t *testing.T) {
	h := newTestHost(t)
	guideWithLink := "![plot](../assets/plot.png)\n"
	rows := []struct {
		setup, query, guide, saved, watched string
	}{
		{"the workspace root open", "[]", "", "root-note.md", "/workspace"},
		{"the folder docs expanded in the explorer", `["docs"]`, "", "docs/extra.md", "/workspace/docs"},
		{"the file docs/guide.md open", "[]", "# Guide\n", "docs/extra.md", "/workspace/docs"},
		{"the file docs/guide.md open with a link to assets/plot.png", "[]", guideWithLink, "assets/plot.png", "/workspace/assets"},
	}
	for _, row := range rows {
		v := unitViewer(t, h)
		files := behaviourAPIWorkspace(t, v)
		files["root-note.md"] = &fstest.MapFile{Data: []byte("root\n")}
		files["docs/extra.md"] = &fstest.MapFile{Data: []byte("extra\n")}
		files["docs/guide.md"] = &fstest.MapFile{Data: []byte(row.guide)}
		files["assets/plot.png"] = &fstest.MapFile{Data: []byte("png")}
		values := url.Values{"dirs": {row.query}}
		if strings.HasPrefix(row.setup, "the file docs/guide.md") {
			values.Set("path", "docs/guide.md")
		}
		events, _, sub := fakeSubscription(t, h)
		events <- struct{}{}
		body := behaviourWatchRun(t, v, "api/events?"+values.Encode(), behaviourWatchStopAfter(2))
		if !behaviourWatchHas(sub.List(), row.watched) {
			t.Fatalf("%s: %s is not watched in %v", row.setup, row.watched, sub.List())
		}
		if !strings.Contains(body, "event: change\n") {
			t.Fatalf("%s: no change event", row.setup)
		}
	}
}

// @scenario specs/behaviours/file-watching.feature: The stream watches at most 256 folder paths and drops the rest
func TestBehaviourWatchDropsFolderPathsBeyondLimit(t *testing.T) {
	h := newTestHost(t)
	v := unitViewer(t, h)
	files := behaviourAPIWorkspace(t, v)
	names := make([]string, 0, maxWatchPaths)
	for index := range maxWatchPaths {
		name := fmt.Sprintf("dir-%03d", index)
		files[name] = &fstest.MapFile{Mode: fs.ModeDir | 0700}
		names = append(names, name)
	}
	encoded, err := json.Marshal(names)
	if err != nil {
		t.Fatal(err)
	}
	events, _, sub := fakeSubscription(t, h)
	events <- struct{}{}
	body := behaviourWatchRun(t, v, "api/events?dirs="+url.QueryEscape(string(encoded)), behaviourWatchStopAfter(2))
	list := sub.List()
	if len(list) != maxWatchPaths {
		t.Fatalf("%d folders watched", len(list))
	}
	if behaviourWatchHas(list, "/workspace/dir-255") {
		t.Fatal("the last folder in sorted order is watched")
	}
	if !behaviourWatchHas(list, "/workspace/dir-254") || !strings.Contains(body, "event: change\n") {
		t.Fatalf("watched %v, body %q", list[len(list)-2:], body)
	}
}

// @scenario specs/behaviours/file-watching.feature: A watched folder that is replaced keeps sending change events
func TestBehaviourWatchReplacedFolderKeepsSendingChanges(t *testing.T) {
	h := newTestHost(t)
	rows := []string{"renamed away and a new folder takes its name", "deleted and created again"}
	for _, row := range rows {
		v := unitViewer(t, h)
		first, second := newBehaviourWatchSub(), newBehaviourWatchSub()
		created := 0
		h.Subscription = func() (*watchSubscription, error) {
			created++
			if created == 1 {
				return first.sub, nil
			}
			return second.sub, nil
		}
		// The first identity check after the event reports a new folder; every later check matches.
		identityChecks := 0
		h.SameFile = func(fs.FileInfo, fs.FileInfo) bool {
			identityChecks++
			return identityChecks != 1
		}
		first.events <- struct{}{}
		body := behaviourWatchRun(t, v, "api/events?dirs="+url.QueryEscape(`["docs"]`), func(n int, stop func()) {
			switch n {
			case 2:
				second.events <- struct{}{}
			case 3:
				stop()
			}
		})
		if created != 2 || !first.closed {
			t.Fatalf("%s: watchers created %d, previous closed %t", row, created, first.closed)
		}
		if !behaviourWatchHas(second.adds, "/workspace/docs") {
			t.Fatalf("%s: replacement watches %v", row, second.adds)
		}
		if count := strings.Count(body, "event: change\n"); count != 2 {
			t.Fatalf("%s: %d change events", row, count)
		}
	}
}

// @scenario specs/behaviours/file-watching.feature: A watcher failure is shown to the reader and the browser reconnects
func TestBehaviourWatchFailureSendsWatchErrorAndEnds(t *testing.T) {
	h := newTestHost(t)
	v := unitViewer(t, h)
	_, errs, _ := fakeSubscription(t, h)
	errs <- errBoundary
	body := behaviourWatchRun(t, v, "api/events?dirs=[]", behaviourWatchStopAfter(99))
	want := "event: watch-error\ndata: {\"message\":\"Live update watcher failed; reconnecting\"}\n\n"
	if !strings.HasSuffix(body, want) {
		t.Fatalf("stream wrote %q, want suffix %q", body, want)
	}
}

// @scenario specs/behaviours/file-watching.feature: A stream that cannot start its watcher is refused with 503
func TestBehaviourWatchStreamRefusedWhenWatcherCannotStart(t *testing.T) {
	h := newTestHost(t)
	v := unitViewer(t, h)
	h.Subscription = func() (*watchSubscription, error) { return nil, errBoundary }
	w := unitResponse(t, v, "GET", "api/events?dirs=[]", 503)
	if got := strings.TrimSpace(w.Body.String()); got != "watcher unavailable" {
		t.Fatalf("text %q", got)
	}
	if got := w.Header().Get("Content-Type"); got == "text/event-stream" {
		t.Fatal("a refused stream was opened")
	}
}

// @scenario specs/behaviours/file-watching.feature: Expanding a folder or opening a file makes its folder report changes
func TestBehaviourWatchExpandedOrOpenedFolderReportsChanges(t *testing.T) {
	h := newTestHost(t)
	rows := []struct {
		query, saved, watched string
	}{
		{"dirs=" + url.QueryEscape(`["docs"]`), "docs/extra.md", "/workspace/docs"},
		{"dirs=[]&path=" + url.QueryEscape("reports/notes.md"), "reports/notes.md", "/workspace/reports"},
	}
	for _, row := range rows {
		v := unitViewer(t, h)
		files := behaviourAPIWorkspace(t, v)
		files["docs/extra.md"] = &fstest.MapFile{Data: []byte("extra\n")}
		files["reports"] = &fstest.MapFile{Mode: fs.ModeDir | 0700}
		files["reports/notes.md"] = &fstest.MapFile{Data: []byte("notes\n")}
		events, _, sub := fakeSubscription(t, h)
		events <- struct{}{}
		body := behaviourWatchRun(t, v, "api/events?"+row.query, behaviourWatchStopAfter(2))
		if !behaviourWatchHas(sub.List(), row.watched) {
			t.Fatalf("%s is not watched in %v", row.watched, sub.List())
		}
		if !strings.Contains(body, "event: change\n") {
			t.Fatalf("no change event for %s", row.saved)
		}
	}
}
