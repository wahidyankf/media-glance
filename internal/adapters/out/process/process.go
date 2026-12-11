// Package process adapts process identity, liveness, and termination signals to the application's ports.
package process

import (
	"context"
	"errors"
	"os"
	"os/signal"
	"syscall"

	"github.com/wahidyankf/media-glance/internal/application"
)

// Ops are the system calls the adapter forwards to.
type Ops struct {
	PID    func() int
	Kill   func(pid int, signal syscall.Signal) error
	Notify func(ctx context.Context, signals ...os.Signal) (context.Context, context.CancelFunc)
}

// System returns the operations of the running process.
func System() Ops {
	return Ops{PID: os.Getpid, Kill: syscall.Kill, Notify: signal.NotifyContext}
}

// Processes forwards each port call to one system call.
type Processes struct {
	ops Ops
}

// New returns processes over ops.
func New(ops Ops) *Processes {
	return &Processes{ops: ops}
}

// Self returns this process's identifier.
func (p *Processes) Self() int {
	return p.ops.PID()
}

// Alive sends signal 0 to pid. A missing process yields an error that matches application.ErrProcessGone and
// keeps the system's text.
func (p *Processes) Alive(pid int) error {
	if err := p.ops.Kill(pid, 0); err != nil {
		return &probeError{err: err}
	}
	return nil
}

// NotifyContext returns a context that ends on an interrupt or a termination signal.
func (p *Processes) NotifyContext(ctx context.Context) (context.Context, context.CancelFunc) {
	return p.ops.Notify(ctx, os.Interrupt, syscall.SIGTERM)
}

// probeError keeps the text of a failed liveness probe and tells whether the process is gone.
type probeError struct {
	err error
}

func (e *probeError) Error() string { return e.err.Error() }

func (e *probeError) Unwrap() error { return e.err }

func (e *probeError) Is(target error) bool {
	return target == application.ErrProcessGone && errors.Is(e.err, syscall.ESRCH)
}
