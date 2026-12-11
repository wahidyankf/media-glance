package testkit_test

import (
	"errors"
	"io"
	"io/fs"
	"testing"
	"time"

	"github.com/wahidyankf/media-glance/internal/testkit"
)

func TestDoublesBehaveAsDocumented(t *testing.T) {
	t.Parallel()

	files := testkit.NewFS()
	paths := files.Paths()
	if _, err := paths.Lstat("/workspace/z.txt"); err != nil {
		t.Fatal(err)
	}
	if _, err := paths.Readlink("/workspace/z.txt"); !errors.Is(err, fs.ErrInvalid) {
		t.Fatalf("readlink: %v", err)
	}
	if _, err := files.Open("/workspace/missing"); err == nil {
		t.Fatal("missing file opened")
	}
	workspace := files.Workspace()
	if _, err := workspace.OpenDir("missing"); err == nil {
		t.Fatal("missing folder opened")
	}
	stat := files.Stat
	files.Stat = func(string) (fs.FileInfo, error) { return nil, testkit.ErrBoundary }
	if _, err := workspace.OpenDir("docs"); err == nil {
		t.Fatal("unstatable folder opened")
	}
	files.Stat = stat
	checkReadDirDouble(t, workspace)
	if testkit.Key("/workspace") != "." || testkit.Key("/workspace/docs/a.md") != "docs/a.md" {
		t.Fatal("key")
	}
}

// checkReadDirDouble checks the batched folder double: its reads, its refusal to read bytes, and its close.
func checkReadDirDouble(t *testing.T, workspace *testkit.Workspace) {
	t.Helper()
	reads := 0
	workspace.OpenDirs = func(string) (fs.ReadDirFile, error) {
		return &testkit.ReadDir{
			OnRead: func() { reads++ }, OnClose: func() error { return testkit.ErrBoundary },
			Entries: make([]fs.DirEntry, 3),
		}, nil
	}
	dir, err := workspace.OpenDir("docs")
	if err != nil {
		t.Fatal(err)
	}
	if entries, err := dir.ReadDir(2); len(entries) != 2 || err != nil || reads != 1 {
		t.Fatalf("batch: %d %v", len(entries), err)
	}
	if _, err := dir.Read(nil); !errors.Is(err, fs.ErrInvalid) {
		t.Fatalf("read folder: %v", err)
	}
	if info, err := dir.Stat(); info != nil || err != nil {
		t.Fatalf("stat folder: %v %v", info, err)
	}
	if err := dir.Close(); !errors.Is(err, testkit.ErrBoundary) {
		t.Fatalf("close folder: %v", err)
	}
}

func TestClockDoubles(t *testing.T) {
	t.Parallel()

	at := time.Unix(9, 0)
	clock := &testkit.Clock{NowFn: func() time.Time { return at }}
	if !clock.Now().Equal(at) {
		t.Fatal("now")
	}
	if !(&testkit.Clock{}).Now().Equal(time.Unix(123, 0)) {
		t.Fatal("fixed now")
	}
	ticker := clock.NewTicker(time.Second)
	ticker.Stop()
	select {
	case <-ticker.C:
		t.Fatal("ticked")
	default:
	}
	called := false
	clock.AfterFunc(time.Second, func() { called = true })
	clock.After = func(_ time.Duration, f func()) { f() }
	clock.AfterFunc(time.Second, func() { called = true })
	if !called {
		t.Fatal("after func")
	}
	timer := testkit.FiringTimer()
	timer.Reset(time.Second)
	timer.Reset(time.Second)
	if timer.Stop() {
		t.Fatal("fired timer stopped")
	}
	if !timer.Stop() {
		t.Fatal("idle timer")
	}
}

func TestReadStreamFailures(t *testing.T) {
	t.Parallel()

	files := testkit.NewFS()
	stream, err := files.Open("/workspace/z.txt")
	if err != nil {
		t.Fatal(err)
	}
	if data, err := io.ReadAll(stream); string(data) != "text" || err != nil {
		t.Fatalf("read: %q %v", data, err)
	}
}
