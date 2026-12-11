//go:build integration

package wiring_test

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"
)

// behaviourWatchStream is a live event stream from the viewer. Each event arrives as its name and its data.
type behaviourWatchStream struct {
	events chan string
}

// behaviourWatchOpen opens the events route over the loopback socket and waits for the stream headers.
// The viewer writes its headers only after its watcher exists, so later file changes are seen.
func behaviourWatchOpen(t *testing.T, address string, query url.Values) *behaviourWatchStream {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, address+"api/events?"+query.Encode(), nil)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("stream status %d", resp.StatusCode)
	}
	t.Cleanup(func() {
		if err := resp.Body.Close(); err != nil {
			t.Log("stream close:", err)
		}
	})
	stream := &behaviourWatchStream{events: make(chan string, 64)}
	go stream.forward(ctx, bufio.NewScanner(resp.Body))
	return stream
}

// forward sends each named event with its data until the stream ends or ctx is done, then closes the events.
func (s *behaviourWatchStream) forward(ctx context.Context, scanner *bufio.Scanner) {
	defer close(s.events)
	name := ""
	for scanner.Scan() {
		line := scanner.Text()
		if value, ok := strings.CutPrefix(line, "event: "); ok {
			name = value
			continue
		}
		if data, ok := strings.CutPrefix(line, "data: "); ok && name != "" {
			select {
			case s.events <- name + " " + data:
			case <-ctx.Done():
				return
			}
			name = ""
		}
	}
}

// next returns the next event as its name and data, failing the test when none arrives in time.
func (s *behaviourWatchStream) next(t *testing.T) string {
	t.Helper()
	const timeout = 5 * time.Second
	select {
	case event, ok := <-s.events:
		if !ok {
			t.Fatal("stream ended")
		}
		return event
	case <-time.After(timeout):
		t.Fatal("no event before the timeout")
	}
	return ""
}

// quiet fails the test when an event arrives within the duration.
func (s *behaviourWatchStream) quiet(t *testing.T, duration time.Duration) {
	t.Helper()
	select {
	case event, ok := <-s.events:
		if ok {
			t.Fatalf("unexpected event %q", event)
		}
	case <-time.After(duration):
	}
}

// settle discards the events that arrive within the duration, so a test starts from a quiet stream.
func (s *behaviourWatchStream) settle(duration time.Duration) {
	deadline := time.After(duration)
	for {
		select {
		case <-s.events:
		case <-deadline:
			return
		}
	}
}

// behaviourWatchWrite writes a workspace file, creating its folder first.
func behaviourWatchWrite(t *testing.T, root, name, content string) {
	t.Helper()
	behaviourAPIWrite(t, root, name, content)
}

// @scenario specs/behaviours/file-watching.feature: A saved change in a watched folder sends a change event
func TestBehaviourWatchServedSavedChangeSendsChangeEvent(t *testing.T) {
	host := newTestHost(t)
	for _, change := range []struct {
		name  string
		apply func(root string) error
	}{
		{"saved in place", func(root string) error {
			return os.WriteFile(filepath.Join(root, "notes.md"), []byte("# Edited\n"), 0o600)
		}},
		{"replaced atomically", func(root string) error {
			temp := filepath.Join(root, ".notes.tmp")
			if err := os.WriteFile(temp, []byte("# Replaced\n"), 0o600); err != nil {
				return err
			}
			return os.Rename(temp, filepath.Join(root, "notes.md"))
		}},
	} {
		t.Run(change.name, func(t *testing.T) {
			root, address := behaviourAPIStart(t, host)
			behaviourWatchWrite(t, root.root, "notes.md", "# Notes\n")
			stream := behaviourWatchOpen(t, address, url.Values{"dirs": {"[]"}})
			if err := change.apply(root.root); err != nil {
				t.Fatal(err)
			}
			if got := stream.next(t); !strings.HasPrefix(got, "change ") {
				t.Fatalf("event %q", got)
			}
		})
	}
}

// @scenario specs/behaviours/file-watching.feature: A burst of saves sends one change event 200 milliseconds after the last save
func TestBehaviourWatchServedBurstSendsOneChangeAfterQuiet(t *testing.T) {
	host := newTestHost(t)
	root, address := behaviourAPIStart(t, host)
	behaviourWatchWrite(t, root.root, "notes.md", "# Notes\n")
	stream := behaviourWatchOpen(t, address, url.Values{"dirs": {"[]"}})
	var last time.Time
	for index := range 5 {
		last = time.Now()
		behaviourWatchWrite(t, root.root, "notes.md", fmt.Sprintf("# Save %d\n", index))
	}
	if got := stream.next(t); !strings.HasPrefix(got, "change ") {
		t.Fatalf("event %q", got)
	}
	// The event leaves the viewer no sooner than 200 milliseconds after its last
	// watcher event, and that event follows the last save, so this bound holds.
	if waited := time.Since(last); waited < 200*time.Millisecond || waited > 3*time.Second {
		t.Fatalf("change arrived %v after the last save", waited)
	}
	stream.quiet(t, 600*time.Millisecond)
}

// @scenario specs/behaviours/file-watching.feature: A change in any folder the viewer shows sends a change event
func TestBehaviourWatchServedChangeInAnyShownFolder(t *testing.T) {
	host := newTestHost(t)
	guideWithLink := "![plot](../assets/plot.png)\n"
	for _, row := range []struct {
		setup, saved string
		values       url.Values
		guide        string
		prepare      func(t *testing.T, root string)
	}{
		{
			"the workspace root open", "root-note.md",
			url.Values{"dirs": {"[]"}},
			"",
			func(t *testing.T, root string) {
				t.Helper()
				behaviourWatchWrite(t, root, "root-note.md", "root\n")
			},
		},
		{
			"the folder docs expanded in the explorer", "docs/extra.md",
			url.Values{"dirs": {`["docs"]`}},
			"",
			func(t *testing.T, root string) {
				t.Helper()
				behaviourWatchWrite(t, root, "docs/extra.md", "extra\n")
			},
		},
		{
			"the file docs/guide.md open", "docs/extra.md",
			url.Values{"dirs": {"[]"}, "path": {"docs/guide.md"}},
			"# Guide\n",
			func(t *testing.T, root string) {
				t.Helper()
				behaviourWatchWrite(t, root, "docs/extra.md", "extra\n")
			},
		},
		{
			"the file docs/guide.md open with a link to assets/plot.png", "assets/plot.png",
			url.Values{"dirs": {"[]"}, "path": {"docs/guide.md"}},
			guideWithLink,
			func(t *testing.T, root string) {
				t.Helper()
				behaviourWatchWrite(t, root, "assets/plot.png", "png\n")
			},
		},
	} {
		t.Run(row.setup, func(t *testing.T) {
			root, address := behaviourAPIStart(t, host)
			row.prepare(t, root.root)
			if row.guide != "" {
				behaviourWatchWrite(t, root.root, "docs/guide.md", row.guide)
			}
			stream := behaviourWatchOpen(t, address, row.values)
			behaviourWatchWrite(t, root.root, row.saved, "changed\n")
			if got := stream.next(t); !strings.HasPrefix(got, "change ") {
				t.Fatalf("event %q", got)
			}
		})
	}
}

// @scenario specs/behaviours/file-watching.feature: The stream watches at most 256 folder paths and drops the rest
func TestBehaviourWatchServedStreamDropsFolderPathsBeyondLimit(t *testing.T) {
	host := newTestHost(t)
	root, address := behaviourAPIStart(t, host)
	names := make([]string, 0, maxWatchPaths)
	for index := range maxWatchPaths {
		name := fmt.Sprintf("dir-%03d", index)
		if err := os.Mkdir(filepath.Join(root.root, name), 0o700); err != nil {
			t.Fatal(err)
		}
		names = append(names, name)
	}
	encoded, err := json.Marshal(names)
	if err != nil {
		t.Fatal(err)
	}
	stream := behaviourWatchOpen(t, address, url.Values{"dirs": {string(encoded)}})
	// The first folder in sorted order is watched, so its save must report.
	behaviourWatchWrite(t, root.root, "dir-000/note.md", "first\n")
	if got := stream.next(t); !strings.HasPrefix(got, "change ") {
		t.Fatalf("event %q", got)
	}
	stream.settle(300 * time.Millisecond)
	// The 257th path, dir-255, is dropped: nothing reports from it.
	behaviourWatchWrite(t, root.root, "dir-255/note.md", "dropped\n")
	stream.quiet(t, time.Second)
}

// @scenario specs/behaviours/file-watching.feature: A watched folder that is replaced keeps sending change events
func TestBehaviourWatchServedReplacedFolderKeepsSendingChanges(t *testing.T) {
	host := newTestHost(t)
	for _, row := range []struct {
		name    string
		replace func(root string) error
	}{
		{"renamed away and a new folder takes its name", func(root string) error {
			if err := os.Rename(filepath.Join(root, "docs"), filepath.Join(root, "previous")); err != nil {
				return err
			}
			return os.Mkdir(filepath.Join(root, "docs"), 0o700)
		}},
		{"deleted and created again", func(root string) error {
			if err := os.RemoveAll(filepath.Join(root, "docs")); err != nil {
				return err
			}
			return os.Mkdir(filepath.Join(root, "docs"), 0o700)
		}},
	} {
		t.Run(row.name, func(t *testing.T) {
			root, address := behaviourAPIStart(t, host)
			behaviourWatchWrite(t, root.root, "docs/guide.md", "# Guide\n")
			stream := behaviourWatchOpen(t, address, url.Values{"dirs": {`["docs"]`}})
			if err := row.replace(root.root); err != nil {
				t.Fatal(err)
			}
			if got := stream.next(t); !strings.HasPrefix(got, "change ") {
				t.Fatalf("event %q", got)
			}
			// The viewer re-watches the new folder before it sends the change above;
			// settling lets any trailing replacement event pass before the probe.
			stream.settle(500 * time.Millisecond)
			behaviourWatchWrite(t, root.root, "docs/after.md", "after\n")
			if got := stream.next(t); !strings.HasPrefix(got, "change ") {
				t.Fatalf("event after replacement %q", got)
			}
		})
	}
}

// @scenario specs/behaviours/file-watching.feature: A watcher failure is shown to the reader and the browser reconnects
func TestBehaviourWatchServedWatcherFailureSendsWatchError(t *testing.T) {
	host := newTestHost(t)
	scratch := t.TempDir()
	root := filepath.Join(scratch, "workspace")
	if err := os.Mkdir(root, 0o700); err != nil {
		t.Fatal(err)
	}
	_, address := behaviourAPIStartIn(t, host, root)
	behaviourWatchWrite(t, root, "notes.md", "# Notes\n")
	stream := behaviourWatchOpen(t, address, url.Values{"dirs": {"[]"}})
	// The viewer reads the watched folder through its parent. Without search
	// permission there, its next reconciliation fails. The change to notes.md
	// is made before the parent is locked, and its debounce runs for 200 milliseconds.
	if err := os.Chmod(filepath.Join(root, "notes.md"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(scratch, 0); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := os.Chmod(scratch, 0o700); err != nil { //nolint:gosec // G302: a directory needs its search bit
			t.Error(err)
		}
	})
	want := `watch-error {"message":"Live update watcher failed; reconnecting"}`
	if got := stream.next(t); got != want {
		t.Fatalf("event %q, want %q", got, want)
	}
}

// @scenario specs/behaviours/file-watching.feature: A stream that cannot start its watcher is refused with 503
func TestBehaviourWatchServedStreamRefusedWithoutWatcher(t *testing.T) {
	host := newTestHost(t)
	_, address := behaviourAPIStart(t, host)
	// A warm-up request leaves a kept-alive connection, which the refused stream reuses.
	if resp, _ := behaviourAPIGet(t, address+"api/info"); resp.StatusCode != http.StatusOK {
		t.Fatalf("warm-up status %d", resp.StatusCode)
	}
	// With no descriptor left to open, the kernel refuses the watcher's inotify
	// instance, which is the failure the viewer reports as unavailable.
	var saved syscall.Rlimit
	if err := syscall.Getrlimit(syscall.RLIMIT_NOFILE, &saved); err != nil {
		t.Fatal(err)
	}
	exhausted := saved
	exhausted.Cur = 0
	if err := syscall.Setrlimit(syscall.RLIMIT_NOFILE, &exhausted); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := syscall.Setrlimit(syscall.RLIMIT_NOFILE, &saved); err != nil {
			t.Error(err)
		}
	})
	resp, body := behaviourAPIGet(t, address+"api/events?dirs=[]")
	if resp.StatusCode != http.StatusServiceUnavailable || strings.TrimSpace(string(body)) != "watcher unavailable" {
		t.Fatalf("status %d body %q", resp.StatusCode, body)
	}
}
