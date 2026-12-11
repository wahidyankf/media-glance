package fsworkspace_test

import (
	"errors"
	"io"
	"io/fs"
	"os"
	"testing"
	"testing/fstest"

	"github.com/wahidyankf/media-glance/internal/adapters/out/fsworkspace"
)

var errBoundary = errors.New("injected boundary failure")

type fakeNativeRoot struct {
	openErr, closeErr, statErr error
	info                       fs.FileInfo
	seen                       string
}

func (r *fakeNativeRoot) Open(name string) (*os.File, error) {
	r.seen = name
	return nil, r.openErr
}

func (r *fakeNativeRoot) Stat(name string) (fs.FileInfo, error) {
	r.seen = name
	return r.info, r.statErr
}

func (r *fakeNativeRoot) Close() error { return r.closeErr }

func TestRootedWorkspaceAdapter(t *testing.T) {
	t.Parallel()
	ops := fsworkspace.Ops{OpenRoot: func(string) (*os.Root, error) { return nil, errBoundary }}
	if _, e := fsworkspace.NewOpener(ops).Open("/workspace"); !errors.Is(e, errBoundary) {
		t.Fatal(e)
	}
	ops.OpenRoot = func(string) (*os.Root, error) { return new(os.Root), nil }
	if _, e := fsworkspace.NewOpener(ops).Open("/workspace"); e != nil {
		t.Fatal(e)
	}
	info, e := fs.Stat(fstest.MapFS{"file": {Data: []byte("safe")}}, "file")
	if e != nil {
		t.Fatal(e)
	}
	native := &fakeNativeRoot{info: info}
	ops.ReadDir = func(*os.File, int) ([]fs.DirEntry, error) { return nil, nil }
	ops.CloseFile = func(io.Closer) error { return nil }
	checkRootedForwarding(t, native, fsworkspace.NewRooted(native, ops))
	checkRootedReadDir(t, native, ops)
}

// checkRootedForwarding checks that a rooted workspace forwards each call to its native root.
func checkRootedForwarding(t *testing.T, native *fakeNativeRoot, root *fsworkspace.Rooted) {
	t.Helper()
	if _, e := root.Open("file"); e != nil || native.seen != "file" {
		t.Fatal(native.seen, e)
	}
	if _, e := root.OpenDir("file"); e != nil || native.seen != "file" {
		t.Fatal(native.seen, e)
	}
	if _, e := root.Stat("file"); e != nil {
		t.Fatal(e)
	}
	if e := root.Close(); e != nil {
		t.Fatal(e)
	}
}

// checkRootedReadDir checks how a rooted workspace lists a folder and reports open, read, and close failures.
func checkRootedReadDir(t *testing.T, native *fakeNativeRoot, ops fsworkspace.Ops) {
	t.Helper()
	root := fsworkspace.NewRooted(native, ops)
	native.openErr = errBoundary
	if _, e := root.ReadDir("dir"); e == nil {
		t.Fatal("open directory")
	}
	native.openErr = nil
	if _, e := root.ReadDir("dir"); e != nil {
		t.Fatal(e)
	}
	ops.ReadDir = func(*os.File, int) ([]fs.DirEntry, error) { return nil, errBoundary }
	if _, e := fsworkspace.NewRooted(native, ops).ReadDir("dir"); e == nil {
		t.Fatal("read directory")
	}
	ops.ReadDir = func(*os.File, int) ([]fs.DirEntry, error) { return nil, nil }
	ops.CloseFile = func(io.Closer) error { return errBoundary }
	if _, e := fsworkspace.NewRooted(native, ops).ReadDir("dir"); e == nil {
		t.Fatal("close directory")
	}
}

type closer struct{ err error }

func (c closer) Close() error { return c.err }

func TestWorkspaceSystemOperationsAreSet(t *testing.T) {
	t.Parallel()
	ops := fsworkspace.System()
	if ops.OpenRoot == nil || ops.ReadDir == nil {
		t.Fatal("system workspace operation missing")
	}
	if e := ops.CloseFile(closer{err: errBoundary}); !errors.Is(e, errBoundary) {
		t.Fatal(e)
	}
	paths := fsworkspace.SystemPaths()
	if paths.EvalSymlinks == nil || paths.Rel == nil || paths.Stat == nil || paths.Lstat == nil ||
		paths.Readlink == nil || paths.SameFile == nil {
		t.Fatal("system path operation missing")
	}
}

func TestPathsForwardEachCall(t *testing.T) {
	t.Parallel()
	info, e := fs.Stat(fstest.MapFS{"file": {Data: []byte("x")}}, "file")
	if e != nil {
		t.Fatal(e)
	}
	var calls []string
	paths := fsworkspace.NewPaths(fsworkspace.PathOps{
		EvalSymlinks: func(p string) (string, error) { calls = append(calls, "eval "+p); return p, nil },
		Rel:          func(b, p string) (string, error) { calls = append(calls, "rel "+b+" "+p); return "x", nil },
		Stat:         func(p string) (fs.FileInfo, error) { calls = append(calls, "stat "+p); return info, nil },
		Lstat:        func(p string) (fs.FileInfo, error) { calls = append(calls, "lstat "+p); return info, nil },
		Readlink:     func(p string) (string, error) { calls = append(calls, "readlink "+p); return "t", nil },
		SameFile:     func(a, b fs.FileInfo) bool { calls = append(calls, "same"); return a == b },
	})
	checkPathNames(t, paths)
	if v, err := paths.Stat("/a"); v != info || err != nil {
		t.Fatal(v, err)
	}
	if v, err := paths.Lstat("/a"); v != info || err != nil {
		t.Fatal(v, err)
	}
	if !paths.SameFile(info, info) || len(calls) != 6 {
		t.Fatal(calls)
	}
}

// checkPathNames checks the calls that answer with a name.
func checkPathNames(t *testing.T, paths *fsworkspace.Paths) {
	t.Helper()
	if v, err := paths.EvalSymlinks("/a"); v != "/a" || err != nil {
		t.Fatal(v, err)
	}
	if v, err := paths.Rel("/a", "/a/x"); v != "x" || err != nil {
		t.Fatal(v, err)
	}
	if v, err := paths.Readlink("/l"); v != "t" || err != nil {
		t.Fatal(v, err)
	}
}
