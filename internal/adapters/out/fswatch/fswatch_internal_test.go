package fswatch

import (
	"errors"
	"runtime"
	"testing"

	"github.com/fsnotify/fsnotify"
)

func TestSourceFromForwardsTheWatcherChannels(t *testing.T) {
	t.Parallel()
	failure := errors.New("no watcher")
	if _, err := sourceFrom(func() (*fsnotify.Watcher, error) { return nil, failure })(); !errors.Is(err, failure) {
		t.Fatal(err)
	}
	events, errs := make(chan fsnotify.Event), make(chan error)
	source, err := sourceFrom(func() (*fsnotify.Watcher, error) {
		return &fsnotify.Watcher{Events: events, Errors: errs}, nil
	})()
	if err != nil || source.Events != (<-chan fsnotify.Event)(events) || source.Errors != (<-chan error)(errs) ||
		source.Add == nil || source.List == nil || source.Close == nil {
		t.Fatal(source, err)
	}
}

func TestForwardStopsWhileWaitingToDeliver(t *testing.T) {
	t.Parallel()
	input := make(chan fsnotify.Event, 1)
	out := make(chan struct{})
	done := make(chan struct{})
	input <- fsnotify.Event{Name: "a", Op: fsnotify.Write}
	finished := make(chan struct{})
	go func() {
		forward(input, out, done)
		close(finished)
	}()
	// The forwarder holds the event and waits for a reader; closing done must release it.
	for len(input) != 0 {
		runtime.Gosched()
	}
	close(done)
	<-finished
	if _, ok := <-out; ok {
		t.Fatal("out stayed open")
	}
}
