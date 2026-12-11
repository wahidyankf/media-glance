package application_test

import (
	"bytes"
	"context"
	"errors"
	"io/fs"
	"maps"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/wahidyankf/media-glance/internal/application"
	"github.com/wahidyankf/media-glance/internal/domain/registry"
	"github.com/wahidyankf/media-glance/internal/testkit"
)

// memoryStore is a registry store double over a map of raw records by state directory and identity.
type memoryStore struct {
	records    map[string]registry.Record
	raw        map[string][]byte
	namesErr   error
	removeErr  error
	publishErr error
	replaced   bool
	removed    []string
}

func newMemoryStore() *memoryStore {
	return &memoryStore{records: map[string]registry.Record{}, raw: map[string][]byte{}}
}

func (s *memoryStore) Publish(_ string, record registry.Record) error {
	if s.publishErr != nil {
		return s.publishErr
	}
	s.records[record.Instance] = record
	s.raw[record.Instance] = []byte(record.Instance)
	return nil
}

func (s *memoryStore) Read(_, instance string) (registry.Record, []byte, error) {
	record, ok := s.records[instance]
	if !ok {
		return registry.Record{}, s.raw[instance], fs.ErrNotExist
	}
	return record, s.raw[instance], nil
}

func (s *memoryStore) Names(string) ([]string, error) {
	return slices.Sorted(maps.Keys(s.raw)), s.namesErr
}

func (s *memoryStore) Raw(_, instance string) ([]byte, error) {
	if s.replaced {
		return []byte("replaced"), nil
	}
	return s.raw[instance], nil
}

func (s *memoryStore) Remove(_, instance string) error {
	if s.removeErr != nil {
		return s.removeErr
	}
	s.removed = append(s.removed, instance)
	delete(s.records, instance)
	delete(s.raw, instance)
	return nil
}

// viewerDouble answers info requests with the identity of a record, or with an override.
type viewerDouble struct {
	answer  func(registry.Record) (registry.Ready, error)
	stopErr error
	stopped []string
}

func (v *viewerDouble) Info(_ context.Context, record registry.Record) (registry.Ready, error) {
	if v.answer != nil {
		return v.answer(record)
	}
	return record.Ready, nil
}

func (v *viewerDouble) RequestStop(_ context.Context, record registry.Record) error {
	v.stopped = append(v.stopped, record.Instance)
	return v.stopErr
}

// newRecord returns a valid record of a viewer on port.
func newRecord(t *testing.T, port int, seed string) registry.Record {
	t.Helper()
	record, err := registry.New(strings.NewReader(strings.Repeat(seed, 64)), registry.Params{
		Root: "/workspace", Port: port, Owner: 1, Initial: "", PID: 2, Started: time.Unix(1, 0),
	})
	if err != nil {
		t.Fatal(err)
	}
	return record
}

func TestRegistryProbeVerifiesTheIdentity(t *testing.T) {
	t.Parallel()

	client := &viewerDouble{}
	admin := application.NewRegistry(newMemoryStore(), client)
	record := newRecord(t, 57300, "a")
	if err := admin.Probe(context.Background(), record); err != nil {
		t.Fatal(err)
	}
	var zero registry.Record
	if err := admin.Probe(context.Background(), zero); !errors.Is(err, registry.ErrInvalidRecord) {
		t.Fatalf("invalid record: %v", err)
	}
	client.answer = func(registry.Record) (registry.Ready, error) { return registry.Ready{}, testkit.ErrBoundary }
	if err := admin.Probe(context.Background(), record); !errors.Is(err, testkit.ErrBoundary) {
		t.Fatalf("unreachable viewer: %v", err)
	}
	client.answer = func(registry.Record) (registry.Ready, error) {
		var stray registry.Ready
		stray.Port = 1
		return stray, nil
	}
	if err := admin.Probe(context.Background(), record); !errors.Is(err, application.ErrIdentityMismatch) {
		t.Fatalf("other viewer: %v", err)
	}
}

// answerFor returns a viewer double that verifies only the named instances.
func answerFor(instances ...string) func(registry.Record) (registry.Ready, error) {
	return func(record registry.Record) (registry.Ready, error) {
		if slices.Contains(instances, record.Instance) {
			return record.Ready, nil
		}
		return registry.Ready{}, testkit.ErrBoundary
	}
}

func TestRegistryListPrunesUnverifiedRecordsItRead(t *testing.T) {
	t.Parallel()

	store := newMemoryStore()
	client := &viewerDouble{}
	admin := application.NewRegistry(store, client)
	live, dead, newer := newRecord(t, 57302, "b"), newRecord(t, 57301, "c"), newRecord(t, 57300, "d")
	for _, record := range []registry.Record{live, dead, newer} {
		if err := admin.Publish("/state", record); err != nil {
			t.Fatal(err)
		}
	}
	store.raw["garbage"] = []byte("garbage")
	client.answer = answerFor(live.Instance, newer.Instance)
	servers, err := admin.List(context.Background(), "/state")
	if err != nil {
		t.Fatal(err)
	}
	if len(servers) != 2 || servers[0].Port != 57300 || servers[1].Port != 57302 {
		t.Fatalf("servers = %+v", servers)
	}
	if !slices.Equal(sorted(store.removed), sorted([]string{dead.Instance, "garbage"})) {
		t.Fatalf("pruned = %v", store.removed)
	}
	checkListFailures(t, admin, store, client)
	store.removeErr = nil
	if err := admin.Remove("/state", live.Instance); err != nil {
		t.Fatal(err)
	}
}

// checkListFailures checks that a replaced record is kept and that prune and names failures are returned.
func checkListFailures(t *testing.T, admin *application.Registry, store *memoryStore, client *viewerDouble) {
	t.Helper()
	store.replaced = true
	client.answer = func(registry.Record) (registry.Ready, error) { return registry.Ready{}, testkit.ErrBoundary }
	if servers, err := admin.List(context.Background(), "/state"); err != nil || len(servers) != 0 || len(store.removed) != 2 {
		t.Fatalf("replaced records were pruned: %v %v %v", servers, err, store.removed)
	}
	store.replaced = false
	store.removeErr = testkit.ErrBoundary
	if _, err := admin.List(context.Background(), "/state"); !errors.Is(err, testkit.ErrBoundary) {
		t.Fatalf("prune failure: %v", err)
	}
	store.namesErr = testkit.ErrBoundary
	if _, err := admin.List(context.Background(), "/state"); !errors.Is(err, testkit.ErrBoundary) {
		t.Fatalf("names failure: %v", err)
	}
}

func TestRegistryStopVerifiesBeforeStopping(t *testing.T) {
	t.Parallel()

	store := newMemoryStore()
	client := &viewerDouble{}
	admin := application.NewRegistry(store, client)
	record := newRecord(t, 57300, "e")
	if err := admin.Publish("/state", record); err != nil {
		t.Fatal(err)
	}
	if err := admin.Stop(context.Background(), "/state", record.Instance); err != nil || len(client.stopped) != 1 {
		t.Fatalf("stop: %v %v", err, client.stopped)
	}
	if err := admin.Stop(context.Background(), "/state", "missing"); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("missing record: %v", err)
	}
	client.answer = func(registry.Record) (registry.Ready, error) {
		var empty registry.Ready
		return empty, nil
	}
	err := admin.Stop(context.Background(), "/state", record.Instance)
	if err == nil || err.Error() != "refusing to stop unverified server: server identity does not match registry" {
		t.Fatalf("unverified stop: %v", err)
	}
	if !bytes.Equal(store.raw[record.Instance], []byte(record.Instance)) {
		t.Fatal("stop changed the record")
	}
}
