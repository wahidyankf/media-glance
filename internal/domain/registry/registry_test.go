package registry_test

import (
	"bytes"
	"errors"
	"strings"
	"testing"
	"testing/iotest"
	"time"

	"github.com/wahidyankf/media-glance/internal/domain/registry"
)

func newRecord(t *testing.T, initial string) registry.Record {
	t.Helper()
	record, err := registry.New(bytes.NewReader(bytes.Repeat([]byte{7}, 48)), registry.Params{
		Root: "/workspace", Port: registry.LowPort, Owner: 1, Initial: initial, PID: 2, Started: time.Unix(123, 0),
	})
	if err != nil {
		t.Fatal(err)
	}
	return record
}

func TestNewRecordIsValidAndCarriesTheInitialFile(t *testing.T) {
	t.Parallel()
	record := newRecord(t, "docs/file #.md")
	if !registry.Valid(record) || !strings.HasSuffix(record.URL, "?file=docs%2Ffile+%23.md") {
		t.Fatalf("%+v", record)
	}
	if record.Instance != "07070707-0707-4707-8707-070707070707" || record.StartedAt != "1970-01-01T00:02:03Z" {
		t.Fatalf("%+v", record)
	}
	if registry.InfoURL(record) != "http://127.0.0.1:57300/v/"+record.Token+"/api/info" ||
		registry.StopURL(record) != "http://127.0.0.1:57300/v/"+record.Token+"/api/stop" {
		t.Fatal("route addresses")
	}
}

func TestNewRecordReportsEntropyFailures(t *testing.T) {
	t.Parallel()
	failure := errors.New("no entropy")
	// Entropy is read before any parameter is used, so the zero parameters stand for any viewer.
	var anyViewer registry.Params
	if _, err := registry.New(iotest.ErrReader(failure), anyViewer); !errors.Is(err, failure) {
		t.Fatal(err)
	}
	short := iotest.TimeoutReader(bytes.NewReader(bytes.Repeat([]byte{1}, 16)))
	if _, err := registry.New(short, anyViewer); err == nil {
		t.Fatal("token entropy failure was lost")
	}
}

func TestValidRefusesBrokenRecords(t *testing.T) {
	t.Parallel()
	good := newRecord(t, "")
	changes := []func(*registry.Record){
		func(r *registry.Record) { r.Version = 2 },
		func(r *registry.Record) { r.Type = "other" },
		func(r *registry.Record) { r.Instance = "bad" },
		func(r *registry.Record) { r.Port = registry.HighPort + 1 },
		func(r *registry.Record) { r.OwnerPID = 0 },
		func(r *registry.Record) { r.PID = 0 },
		func(r *registry.Record) { r.Root = "relative" },
		func(r *registry.Record) { r.Token = strings.Repeat("x", 64) },
		func(r *registry.Record) { r.URL = "%" },
		func(r *registry.Record) { r.URL = "https://evil" },
	}
	for i, change := range changes {
		bad := good
		change(&bad)
		if registry.Valid(bad) {
			t.Errorf("change %d accepted", i)
		}
	}
	for _, value := range []string{"", "bad", strings.Repeat("a", 36), "01234567-0123-0123-0123-01234567890G"} {
		if registry.ValidIdentity(value) {
			t.Error(value)
		}
	}
}
