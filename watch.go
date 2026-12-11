package main

import (
	"encoding/json"
	"fmt"
	"net/http"

	"github.com/wahidyankf/media-glance/internal/application"
)

const maxWatchPaths = application.MaxWatchPaths

const maxWatchQuery = 32768

func (v *viewer) watcher() *application.Watcher {
	if v.session != nil {
		return v.session.Watcher
	}
	return application.NewWatcher(v.browser(), application.WatchDeps{Subscribe: newSubscription, Clock: hostClock{}, Diag: hostDiag{}})
}

func (v *viewer) canonicalFileParent(name string) string {
	return v.watcher().CanonicalFileParent(name)
}

func (v *viewer) watchPaths(dirs []string, selected string) []string {
	return v.watcher().WatchPaths(dirs, selected)
}

func (v *viewer) events(w http.ResponseWriter, r *http.Request) {
	var dirs []string
	encoded := r.URL.Query().Get("dirs")
	if len(encoded) > maxWatchQuery || json.Unmarshal([]byte(encoded), &dirs) != nil {
		writeFailure(w, application.ErrInvalidDirectories())
		return
	}
	request, err := application.NewWatchRequest(dirs, r.URL.Query().Get("path"))
	if err != nil {
		writeFailure(w, err)
		return
	}
	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming unavailable", http.StatusInternalServerError)
		return
	}
	stream, err := v.watcher().Open(request)
	if err != nil {
		writeFailure(w, err)
		return
	}
	defer stream.Close()
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("X-Accel-Buffering", "no")
	if _, err := fmt.Fprint(w, "retry: 1000\n\n: connected\n\n"); err != nil {
		return
	}
	flusher.Flush()
	stream.Run(r.Context(), func(signal application.Signal) error { return writeSignal(w, flusher, signal) })
}

// writeSignal writes one watch signal as a server-sent event and flushes it.
func writeSignal(w http.ResponseWriter, flusher http.Flusher, signal application.Signal) error {
	var err error
	switch signal.Kind {
	case application.SignalChange:
		_, err = fmt.Fprintf(w, "event: change\ndata: {\"version\":%d}\n\n", signal.Version)
	case application.SignalAlive:
		_, err = fmt.Fprint(w, ": alive\n\n")
	case application.SignalFailure:
		const payload = `{"message":"Live update watcher failed; reconnecting"}`
		_, err = fmt.Fprintf(w, "event: watch-error\ndata: %s\n\n", payload)
	}
	if err != nil {
		return err
	}
	flusher.Flush()
	return nil
}

func (v *viewer) watchError(w http.ResponseWriter, flusher http.Flusher, err error) {
	host.stderr.Println("watch events:", err)
	if writeErr := writeSignal(w, flusher, application.Signal{Kind: application.SignalFailure}); writeErr != nil {
		host.stderr.Println("watch error response:", writeErr)
	}
}
