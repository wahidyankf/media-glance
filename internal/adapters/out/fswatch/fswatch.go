// Package fswatch adapts fsnotify to the application's watch subscription. One goroutine per subscription
// forwards change events as signals and ends when the subscription closes.
package fswatch

import (
	"sync"

	"github.com/fsnotify/fsnotify"

	"github.com/wahidyankf/media-glance/internal/application"
)

// Source is the part of an fsnotify watcher a subscription uses.
type Source struct {
	Events <-chan fsnotify.Event
	Errors <-chan error
	Add    func(name string) error
	List   func() []string
	Close  func() error
}

// Ops are the watcher calls the adapter forwards to.
type Ops struct {
	NewSource func() (Source, error)
}

// System returns the operations of fsnotify.
func System() Ops {
	return Ops{NewSource: sourceFrom(fsnotify.NewWatcher)}
}

// sourceFrom returns a source factory over a watcher constructor.
func sourceFrom(create func() (*fsnotify.Watcher, error)) func() (Source, error) {
	return func() (Source, error) {
		watcher, err := create()
		if err != nil {
			return Source{}, err
		}
		return Source{
			Events: watcher.Events, Errors: watcher.Errors, Add: watcher.Add, List: watcher.WatchList,
			Close: watcher.Close,
		}, nil
	}
}

// Watcher creates subscriptions.
type Watcher struct {
	ops Ops
}

// New returns a watcher over ops.
func New(ops Ops) *Watcher {
	return &Watcher{ops: ops}
}

// Subscribe starts a subscription with no folder watched yet.
func (w *Watcher) Subscribe() (*application.Subscription, error) {
	source, err := w.ops.NewSource()
	if err != nil {
		return nil, err
	}
	events := make(chan struct{})
	done := make(chan struct{})
	go forward(source.Events, events, done)
	var once sync.Once
	closeSource := func() error {
		once.Do(func() { close(done) })
		return source.Close()
	}
	return &application.Subscription{
		Events: events, Errors: source.Errors, Add: source.Add, List: source.List, Close: closeSource,
	}, nil
}

// forward signals each event on out until in closes or done is closed, then closes out.
func forward(in <-chan fsnotify.Event, out chan<- struct{}, done <-chan struct{}) {
	defer close(out)
	for {
		select {
		case _, ok := <-in:
			if !ok {
				return
			}
			select {
			case out <- struct{}{}:
			case <-done:
				return
			}
		case <-done:
			return
		}
	}
}
