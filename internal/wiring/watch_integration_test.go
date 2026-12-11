//go:build integration

package wiring_test

import (
	"testing"
	"time"

	"github.com/wahidyankf/media-glance/internal/wiring"
)

// The default watch timer is the one path that creates a real timer, so only this integration test runs it; the unit
// tests inject a timer factory.
func TestDefaultWatchTimerStopsBeforeItFires(t *testing.T) {
	timer := wiring.System().NewTimer(time.Hour)
	if !timer.Stop() {
		t.Fatal("new watch timer had already fired")
	}
}
