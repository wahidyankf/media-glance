package application

import "errors"

// Kind classifies a use case failure so an inbound adapter can map it to its transport once.
type Kind int

// The kinds of a use case failure.
const (
	KindInvalid Kind = iota + 1
	KindForbidden
	KindNotFound
	KindInternal
	KindUnavailable
)

// Error is a use case failure: its kind, the only text a client may see, and the cause kept for the log.
type Error struct {
	Kind   Kind
	Public string
	Err    error
}

// Error returns the public text and, when there is one, the cause.
func (e *Error) Error() string {
	if e.Err == nil {
		return e.Public
	}
	return e.Public + ": " + e.Err.Error()
}

// Unwrap returns the cause.
func (e *Error) Unwrap() error { return e.Err }

func failure(kind Kind, public string, err error) *Error {
	return &Error{Kind: kind, Public: public, Err: err}
}

// KindOf returns the kind of a use case failure, or KindInternal for any other error.
func KindOf(err error) (Kind, string) {
	if failed, ok := errors.AsType[*Error](err); ok {
		return failed.Kind, failed.Public
	}
	return KindInternal, "internal error"
}
