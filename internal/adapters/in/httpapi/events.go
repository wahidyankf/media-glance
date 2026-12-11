package httpapi

import (
	"encoding/json"
	"fmt"
	"net/http"

	"github.com/wahidyankf/media-glance/internal/application"
)

// maxWatchQuery bounds the encoded folder list of a watch request.
const maxWatchQuery = 32768

const watchFailurePayload = `{"message":"Live update watcher failed; reconnecting"}`

// Events streams live update signals for the folders in the dirs parameter and the file in the path parameter as
// server-sent events until the client leaves or the watcher fails.
func (h *Handler) Events(w http.ResponseWriter, r *http.Request) {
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
	stream, err := h.session.Watcher.Open(request)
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
		_, err = fmt.Fprintf(w, "event: watch-error\ndata: %s\n\n", watchFailurePayload)
	}
	if err != nil {
		return fmt.Errorf("write event: %w", err)
	}
	flusher.Flush()
	return nil
}
