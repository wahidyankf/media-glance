// Package clock adapts the system clock to the application's Clock port. It is the only package that reads the
// wall clock or starts timers.
package clock

import (
	"time"

	"github.com/wahidyankf/media-glance/internal/application"
)

// Ops are the clock calls the adapter forwards to.
type Ops struct {
	Now       func() time.Time
	NewTimer  func(d time.Duration) *time.Timer
	NewTicker func(d time.Duration) *time.Ticker
	AfterFunc func(d time.Duration, f func()) *time.Timer
}

// System returns the operations of the real clock.
func System() Ops {
	return Ops{Now: time.Now, NewTimer: time.NewTimer, NewTicker: time.NewTicker, AfterFunc: time.AfterFunc}
}

// Clock forwards each port call to one clock operation.
type Clock struct {
	ops Ops
}

// New returns a clock over ops.
func New(ops Ops) *Clock {
	return &Clock{ops: ops}
}

// Now returns the current time.
func (c *Clock) Now() time.Time {
	return c.ops.Now()
}

// NewTimer starts a timer that fires once after d.
func (c *Clock) NewTimer(d time.Duration) *application.Timer {
	timer := c.ops.NewTimer(d)
	return &application.Timer{C: timer.C, Stop: timer.Stop, Reset: timer.Reset}
}

// NewTicker starts a ticker with period d.
func (c *Clock) NewTicker(d time.Duration) *application.Ticker {
	ticker := c.ops.NewTicker(d)
	return &application.Ticker{C: ticker.C, Stop: ticker.Stop}
}

// AfterFunc calls f in its own goroutine after d.
func (c *Clock) AfterFunc(d time.Duration, f func()) {
	c.ops.AfterFunc(d, f)
}
