package application_test

import (
	"errors"
	"testing"

	"github.com/wahidyankf/media-glance/internal/application"
	"github.com/wahidyankf/media-glance/internal/testkit"
)

func TestUseCaseErrorKeepsPublicTextAndCause(t *testing.T) {
	t.Parallel()

	bare := &application.Error{Kind: application.KindInvalid, Public: "bad", Err: nil}
	if bare.Error() != "bad" || bare.Unwrap() != nil {
		t.Fatalf("bare error: %q", bare.Error())
	}
	wrapped := &application.Error{Kind: application.KindNotFound, Public: "gone", Err: testkit.ErrBoundary}
	if wrapped.Error() != "gone: injected boundary failure" || !errors.Is(wrapped, testkit.ErrBoundary) {
		t.Fatalf("wrapped error: %q", wrapped.Error())
	}
	if kind, text := application.KindOf(wrapped); kind != application.KindNotFound || text != "gone" {
		t.Fatalf("kind of use case failure: %v %q", kind, text)
	}
	if kind, text := application.KindOf(testkit.ErrBoundary); kind != application.KindInternal || text != "internal error" {
		t.Fatalf("kind of plain error: %v %q", kind, text)
	}
}
