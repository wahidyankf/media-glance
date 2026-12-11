package clock_test

import (
	"testing"
	"time"

	"github.com/wahidyankf/media-glance/internal/adapters/out/clock"
)

func TestClockForwardsEachCall(t *testing.T) {
	t.Parallel()
	ticks := make(chan time.Time)
	var after time.Duration
	clocks := clock.New(clock.Ops{
		Now:       func() time.Time { return time.Unix(7, 0) },
		NewTimer:  func(time.Duration) *time.Timer { return &time.Timer{C: ticks} },
		NewTicker: func(time.Duration) *time.Ticker { return &time.Ticker{C: ticks} },
		AfterFunc: func(d time.Duration, f func()) *time.Timer { after = d; f(); return nil },
	})
	if !clocks.Now().Equal(time.Unix(7, 0)) {
		t.Fatal("now not forwarded")
	}
	if timer := clocks.NewTimer(time.Second); timer.C != (<-chan time.Time)(ticks) || timer.Stop == nil || timer.Reset == nil {
		t.Fatal("timer not forwarded")
	}
	if ticker := clocks.NewTicker(time.Second); ticker.C != (<-chan time.Time)(ticks) || ticker.Stop == nil {
		t.Fatal("ticker not forwarded")
	}
	called := false
	clocks.AfterFunc(time.Minute, func() { called = true })
	if !called || after != time.Minute {
		t.Fatal("after not forwarded")
	}
}

func TestSystemClockOperationsAreSet(t *testing.T) {
	t.Parallel()
	ops := clock.System()
	if ops.Now == nil || ops.NewTimer == nil || ops.NewTicker == nil || ops.AfterFunc == nil {
		t.Fatal("system clock operation missing")
	}
}
