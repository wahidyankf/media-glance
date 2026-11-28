//go:build integration

package main

import (
	"testing"
	"time"
)

// The default watch timer is the one path that creates a real timer, so only this integration test runs it; the unit
// tests inject a timer factory.
func TestDefaultWatchTimerStopsBeforeItFires(t *testing.T) {
	timer := newWatchTimer(time.Hour)
	if !timer.Stop() {
		t.Fatal("new watch timer had already fired")
	}
}
