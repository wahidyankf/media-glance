package application

import "time"

// Timer is a stoppable one-shot timer. A test fires it by sending on C.
type Timer struct {
	C     <-chan time.Time
	Stop  func() bool
	Reset func(d time.Duration) bool
}

// Disarm stops a timer and drains a tick it had already sent, so a later Reset starts clean.
func (t *Timer) Disarm() {
	if !t.Stop() {
		<-t.C
	}
}

// Ticker delivers ticks on C until it is stopped.
type Ticker struct {
	C    <-chan time.Time
	Stop func()
}

// Clock is the only source of time for the application.
type Clock interface {
	Now() time.Time
	NewTimer(d time.Duration) *Timer
	NewTicker(d time.Duration) *Ticker
	AfterFunc(d time.Duration, f func())
}
