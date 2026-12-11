package httpapi

import (
	"net/http"
	"testing"

	"github.com/wahidyankf/media-glance/internal/application"
)

func TestStatusOfMapsEveryKind(t *testing.T) {
	t.Parallel()
	cases := map[application.Kind]int{
		application.KindInvalid: http.StatusBadRequest, application.KindForbidden: http.StatusForbidden,
		application.KindNotFound: http.StatusNotFound, application.KindUnavailable: http.StatusServiceUnavailable,
		application.KindInternal: http.StatusInternalServerError, application.Kind(0): http.StatusInternalServerError,
	}
	for kind, want := range cases {
		if got := statusOf(kind); got != want {
			t.Errorf("statusOf(%d) = %d, want %d", kind, got, want)
		}
	}
}
