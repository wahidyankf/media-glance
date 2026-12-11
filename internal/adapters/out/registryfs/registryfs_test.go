package registryfs_test

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"os"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/wahidyankf/media-glance/internal/adapters/out/registryfs"
	"github.com/wahidyankf/media-glance/internal/domain/registry"
)

var errBoundary = errors.New("injected boundary failure")

type tempStream struct {
	bytes.Buffer

	writeErr, closeErr error
}

func (r *tempStream) Write(b []byte) (int, error) {
	if r.writeErr != nil {
		return 0, r.writeErr
	}
	return r.Buffer.Write(b)
}

func (r *tempStream) Close() error { return r.closeErr }

func record(t *testing.T) registry.Record {
	t.Helper()
	r, err := registry.New(bytes.NewReader(make([]byte, 48)), registry.Params{Root: "/w", Port: registry.LowPort, Owner: 1, Initial: "", PID: 2, Started: time.Time{}})
	if err != nil {
		t.Fatal(err)
	}
	return r
}

// memoryOps keeps the state directory in a map file system and logs each change.
func memoryOps(files fstest.MapFS, log *[]string) registryfs.Ops {
	key := func(name string) string { return strings.TrimPrefix(name, "/") }
	return registryfs.Ops{
		MkdirAll: func(p string, _ fs.FileMode) error { *log = append(*log, "mkdir "+p); return nil },
		Chmod:    func(p string, _ fs.FileMode) error { *log = append(*log, "chmod "+p); return nil },
		CreateTemp: func(string, string) (io.WriteCloser, string, error) {
			*log = append(*log, "temp")
			return &tempStream{}, "/state/.media-viewer-1", nil
		},
		Link:     func(a, b string) error { *log = append(*log, "link "+a+" "+b); return nil },
		Remove:   func(p string) error { *log = append(*log, "remove "+p); return nil },
		Lstat:    func(p string) (fs.FileInfo, error) { return fs.Stat(files, key(p)) },
		ReadFile: func(p string) ([]byte, error) { return fs.ReadFile(files, key(p)) },
		ReadDir:  func(p string) ([]fs.DirEntry, error) { return fs.ReadDir(files, key(p)) },
	}
}

func TestPublishStagesThenLinksUnderTheIdentity(t *testing.T) {
	t.Parallel()
	r := record(t)
	var log []string
	if err := registryfs.New(memoryOps(fstest.MapFS{}, &log)).Publish("/state", r); err != nil {
		t.Fatal(err)
	}
	want := "mkdir /state,chmod /state,temp,link /state/.media-viewer-1 /state/" + r.Instance +
		".json,remove /state/.media-viewer-1"
	if strings.Join(log, ",") != want {
		t.Fatal(log)
	}
}

func TestRegistryPublicationFailures(t *testing.T) {
	t.Parallel()
	record := record(t)
	var log []string
	failing := map[string]func(*registryfs.Ops){
		"mkdir": func(o *registryfs.Ops) { o.MkdirAll = func(string, fs.FileMode) error { return errBoundary } },
		"chmod": func(o *registryfs.Ops) { o.Chmod = func(string, fs.FileMode) error { return errBoundary } },
		"temp": func(o *registryfs.Ops) {
			o.CreateTemp = func(string, string) (io.WriteCloser, string, error) { return nil, "", errBoundary }
		},
		"write": func(o *registryfs.Ops) {
			o.CreateTemp = func(string, string) (io.WriteCloser, string, error) {
				return &tempStream{writeErr: errBoundary}, "t", nil
			}
		},
		"close": func(o *registryfs.Ops) {
			o.CreateTemp = func(string, string) (io.WriteCloser, string, error) {
				return &tempStream{closeErr: errBoundary}, "t", nil
			}
		},
	}
	for name, change := range failing {
		ops := memoryOps(fstest.MapFS{}, &log)
		change(&ops)
		if _, err := registryfs.New(ops).Stage("/state", record); err == nil {
			t.Error(name)
		}
	}
	ops := memoryOps(fstest.MapFS{}, &log)
	ops.Link = func(string, string) error { return errBoundary }
	if err := registryfs.New(ops).Commit("/state", record, "/temp"); err == nil {
		t.Fatal("link")
	}
	ops = memoryOps(fstest.MapFS{}, &log)
	ops.Remove = func(string) error { return errBoundary }
	if err := registryfs.New(ops).Commit("/state", record, "/temp"); err == nil {
		t.Fatal("remove temp")
	}
	if err := registryfs.New(ops).Remove("/state", record.Instance); err == nil {
		t.Fatal("remove")
	}
	ops.Remove = func(string) error { return os.ErrNotExist }
	if err := registryfs.New(ops).Remove("/state", record.Instance); err != nil {
		t.Fatal(err)
	}
	ops.MkdirAll = func(string, fs.FileMode) error { return errBoundary }
	if err := registryfs.New(ops).Publish("/state", record); err == nil {
		t.Fatal("publish")
	}
}

func TestReadNamesAndRaw(t *testing.T) {
	t.Parallel()
	record := record(t)
	data, err := json.Marshal(record)
	if err != nil {
		t.Fatal(err)
	}
	other := "01234567-0123-4123-8123-012345678901"
	files := fstest.MapFS{
		"state/" + record.Instance + ".json": {Data: data}, "state/" + other + ".json": {Data: []byte("invalid")},
		"state/ignore": {}, "state/bad.json": {}, "state/big-" + other + ".json": {},
		"wrong/" + record.Instance + ".json": {Data: data}, "link/" + record.Instance + ".json": {Mode: fs.ModeSymlink},
	}
	var log []string
	store := registryfs.New(memoryOps(files, &log))
	got, raw, err := store.Read("/state", record.Instance)
	if err != nil || got != record || !bytes.Equal(raw, data) {
		t.Fatal(got, err)
	}
	checkReadFailures(t, store, files, record.Instance, other)
	checkNamesAndRaw(t, store, record.Instance, other, data)
	ops := memoryOps(files, &log)
	ops.ReadDir = func(string) ([]fs.DirEntry, error) { return nil, errBoundary }
	if _, err := registryfs.New(ops).Names("/state"); !errors.Is(err, errBoundary) {
		t.Fatal(err)
	}
	ops = memoryOps(files, &log)
	ops.ReadFile = func(string) ([]byte, error) { return nil, errBoundary }
	if _, _, err := registryfs.New(ops).Read("/state", record.Instance); !errors.Is(err, errBoundary) {
		t.Fatal(err)
	}
}

// checkReadFailures checks reads of an undecodable, a mismatched, a linked, and a missing record.
func checkReadFailures(t *testing.T, store *registryfs.Store, files fstest.MapFS, instance, other string) {
	t.Helper()
	if _, raw, readErr := store.Read("/state", other); readErr == nil || raw == nil {
		t.Fatal("undecodable record")
	}
	files["state/"+other+".json"] = &fstest.MapFile{Data: []byte("{}")}
	if _, _, readErr := store.Read("/state", other); !errors.Is(readErr, registryfs.ErrInvalidIdentity) {
		t.Fatal(readErr)
	}
	if _, _, readErr := store.Read("/link", instance); !errors.Is(readErr, registryfs.ErrInvalidFile) {
		t.Fatal(readErr)
	}
	if _, _, readErr := store.Read("/missing", instance); readErr == nil {
		t.Fatal("missing record")
	}
}

// checkNamesAndRaw checks the listed record names and a raw record read.
func checkNamesAndRaw(t *testing.T, store *registryfs.Store, instance, other string, data []byte) {
	t.Helper()
	names, err := store.Names("/state")
	if err != nil || strings.Join(names, ",") != other+","+instance && strings.Join(names, ",") != instance+","+other {
		t.Fatal(names, err)
	}
	if names, err := store.Names("/missing"); err != nil || len(names) != 0 {
		t.Fatal(names, err)
	}
	if b, err := store.Raw("/state", instance); err != nil || !bytes.Equal(b, data) {
		t.Fatal(err)
	}
}

func TestRegistrySystemOperationsAreSet(t *testing.T) {
	t.Parallel()
	ops := registryfs.System()
	if ops.MkdirAll == nil || ops.Chmod == nil || ops.CreateTemp == nil || ops.Link == nil || ops.Remove == nil ||
		ops.Lstat == nil || ops.ReadFile == nil || ops.ReadDir == nil {
		t.Fatal("system registry operation missing")
	}
}
