//go:build integration

package wiring_test

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestRegistryListBetweenStageAndPublish(t *testing.T) {
	host := newTestHost(t)
	view, _ := fixture(t, host)
	state := t.TempDir()
	temporary, err := host.stageRecord(state, view.record)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if removeErr := os.Remove(temporary); removeErr != nil && !os.IsNotExist(removeErr) {
			t.Error(removeErr)
		}
	})
	checkStagedHidden(t, host, state, temporary)
	if publishRecordErr := host.publishRecord(state, view.record, temporary); publishRecordErr != nil {
		t.Fatal(publishRecordErr)
	}
	checkPublishedStop(t, host, view, state)
}

// checkStagedHidden checks that a staged record is neither listed nor pruned and is readable only by its owner.
func checkStagedHidden(t *testing.T, host *testHost, state, temporary string) {
	t.Helper()
	// Interleave listing while the complete, closed file is not yet published.
	servers, err := host.listServers(context.Background(), state)
	if err != nil {
		t.Fatal(err)
	}
	if len(servers) != 0 {
		t.Fatalf("staged registry was visible before publication: %v", servers)
	}
	info, err := os.Stat(temporary)
	if err != nil {
		t.Fatalf("listing pruned staged record: %v", err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("staged mode=%v", info.Mode())
	}
}

// checkPublishedStop checks that the published record is listed and that a stop through it reaches the viewer.
func checkPublishedStop(t *testing.T, host *testHost, view *viewer, state string) {
	t.Helper()
	servers, err := host.listServers(context.Background(), state)
	if err != nil || len(servers) != 1 || servers[0].Instance != view.record.Instance {
		t.Fatalf("published list=%v err=%v", servers, err)
	}
	if _, err := os.Stat(filepath.Join(state, view.record.Instance+".json")); err != nil {
		t.Fatal(err)
	}
	stopped := make(chan struct{})
	view.stop = func() { close(stopped) }
	if err := host.stopServer(context.Background(), state, view.record.Instance); err != nil {
		t.Fatal(err)
	}
	select {
	case <-stopped:
	case <-time.After(time.Second):
		t.Fatal("authenticated published stop was not delivered")
	}
}
