package fswatch_test

import (
	"errors"
	"testing"

	"github.com/fsnotify/fsnotify"

	"github.com/wahidyankf/media-glance/internal/adapters/out/fswatch"
)

var errBoundary = errors.New("injected boundary failure")

func TestWatchFactoryForwardsEveryOperation(t *testing.T) {
	t.Parallel()
	if _, err := fswatch.New(fswatch.Ops{NewSource: func() (fswatch.Source, error) {
		return fswatch.Source{}, errBoundary
	}}).Subscribe(); !errors.Is(err, errBoundary) {
		t.Fatal(err)
	}
	raw := make(chan fsnotify.Event)
	closed := 0
	source := fswatch.Source{
		Events: raw, Errors: make(chan error), Add: func(string) error { return errBoundary },
		List: func() []string { return []string{"/w"} }, Close: func() error { closed++; return nil },
	}
	sub, err := fswatch.New(fswatch.Ops{NewSource: func() (fswatch.Source, error) { return source, nil }}).Subscribe()
	if err != nil {
		t.Fatal(err)
	}
	for _, op := range []fsnotify.Op{fsnotify.Write, fsnotify.Create, fsnotify.Remove, fsnotify.Rename, fsnotify.Chmod} {
		raw <- fsnotify.Event{Name: "/w/a", Op: op}
		if _, ok := <-sub.Events; !ok {
			t.Fatalf("%s was not forwarded", op)
		}
	}
	if !errors.Is(sub.Add("/w"), errBoundary) || len(sub.List()) != 1 {
		t.Fatal("add or list not forwarded")
	}
	close(raw)
	if _, ok := <-sub.Events; ok {
		t.Fatal("events stayed open after the source closed")
	}
	if err := sub.Close(); err != nil || closed != 1 {
		t.Fatal(err, closed)
	}
}

func TestWatchCloseStopsAForwarderWaitingToDeliver(t *testing.T) {
	t.Parallel()
	raw := make(chan fsnotify.Event, 1)
	source := fswatch.Source{Events: raw, Close: func() error { return errBoundary }}
	sub, err := fswatch.New(fswatch.Ops{NewSource: func() (fswatch.Source, error) { return source, nil }}).Subscribe()
	if err != nil {
		t.Fatal(err)
	}
	raw <- fsnotify.Event{Name: "/w/a", Op: fsnotify.Write}
	if err := sub.Close(); !errors.Is(err, errBoundary) {
		t.Fatal(err)
	}
	for range sub.Events {
		// Drain a signal the forwarder delivered before it saw the close.
	}
	if err := sub.Close(); !errors.Is(err, errBoundary) {
		t.Fatal("second close")
	}
}

func TestWatchSystemOperationsAreSet(t *testing.T) {
	t.Parallel()
	if fswatch.System().NewSource == nil {
		t.Fatal("system watcher operation missing")
	}
}
