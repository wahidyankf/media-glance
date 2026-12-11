package httpapi

import (
	"net/http"

	"github.com/wahidyankf/media-glance/internal/application"
)

// statusOf maps a use case failure kind to its HTTP status.
func statusOf(kind application.Kind) int {
	switch kind {
	case application.KindInvalid:
		return http.StatusBadRequest
	case application.KindForbidden:
		return http.StatusForbidden
	case application.KindNotFound:
		return http.StatusNotFound
	case application.KindUnavailable:
		return http.StatusServiceUnavailable
	case application.KindInternal:
		return http.StatusInternalServerError
	default:
		return http.StatusInternalServerError
	}
}

// writeFailure answers with the public text and the status of a use case failure. It is the only place that turns
// an application failure into a response.
func writeFailure(w http.ResponseWriter, err error) {
	kind, text := application.KindOf(err)
	http.Error(w, text, statusOf(kind))
}
