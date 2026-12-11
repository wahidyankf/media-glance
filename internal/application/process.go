package application

import "errors"

// ErrProcessGone matches the error of a process probe when the process no longer exists.
var ErrProcessGone = errors.New("process is gone")

// Gone reports whether a process probe failed because the process has ended.
func Gone(err error) bool {
	return errors.Is(err, ErrProcessGone)
}

// Processes inspects the processes a viewer depends on.
type Processes interface {
	// Self returns the viewer's own process identifier.
	Self() int
	// Alive returns nil while a process exists, and an error matching ErrProcessGone once it has ended.
	Alive(pid int) error
}
