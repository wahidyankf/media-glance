package application_test

import (
	"bytes"
	"io"
	"io/fs"
	"testing"
	"testing/fstest"

	"github.com/wahidyankf/media-glance/internal/application"
	"github.com/wahidyankf/media-glance/internal/testkit"
)

// newBrowser returns a browser over the default in-memory workspace.
func newBrowser(t *testing.T) (*application.Browser, *testkit.FS, *testkit.Diag) {
	t.Helper()
	return newBrowserWith(t, testkit.Renderer{})
}

// newBrowserWith returns a browser over the default in-memory workspace and a renderer double.
func newBrowserWith(t *testing.T, renderer testkit.Renderer) (*application.Browser, *testkit.FS, *testkit.Diag) {
	t.Helper()
	files := testkit.NewFS()
	diag := &testkit.Diag{}
	deps := application.BrowseDeps{Paths: files.Paths(), Render: renderer, Clock: &testkit.Clock{}, Diag: diag}
	return application.NewBrowser(testkit.Root, files.Workspace(), deps), files, diag
}

// fstestFile returns a small regular file.
func fstestFile() *fstest.MapFile { return &fstest.MapFile{Data: []byte("x")} }

// fstestPipe returns a named pipe.
func fstestPipe() *fstest.MapFile { return &fstest.MapFile{Mode: fs.ModeNamedPipe} }

// fstestDir returns a private directory.
func fstestDir() *fstest.MapFile { return &fstest.MapFile{Mode: fs.ModeDir | 0o700} }

// fstestAsset returns a document that links one asset inside the workspace and one outside it.
func fstestAsset() *fstest.MapFile {
	return &fstest.MapFile{Data: []byte("![a](../assets/x.png) ![b](../../outside.png)")}
}

func TestRootedResolutionAndReadFailures(t *testing.T) {
	t.Parallel()

	browser, files, _ := newBrowser(t)
	savedRel := files.Rel
	calls := 0
	files.Rel = func(a, c string) (string, error) {
		calls++
		if calls == 2 {
			return "", testkit.ErrBoundary
		}
		return savedRel(a, c)
	}
	if _, _, e := browser.Resolve("README.md"); e == nil {
		t.Fatal("relative failure")
	}
	files.Rel = savedRel
	originalStat := files.Stat
	count := 0
	files.Stat = func(p string) (fs.FileInfo, error) {
		count++
		if count == 2 {
			return nil, testkit.ErrBoundary
		}
		return originalStat(p)
	}
	if _, _, e := browser.Resolve("README.md"); e == nil {
		t.Fatal("rooted stat")
	}
	files.Stat = originalStat
	if _, e := browser.ReadContent("/workspace/README.md"); e != nil {
		t.Fatal(e)
	}
	files.Open = func(string) (io.ReadSeekCloser, error) { return nil, testkit.ErrBoundary }
	if _, e := browser.ReadContent("/workspace/README.md"); e == nil {
		t.Fatal("open content")
	}
	files.Open = func(string) (io.ReadSeekCloser, error) {
		return &testkit.ReadStream{Reader: bytes.NewReader(nil), ReadErr: testkit.ErrBoundary, CloseErr: testkit.ErrBoundary}, nil
	}
	if _, e := browser.ReadContent("/workspace/README.md"); e == nil {
		t.Fatal("read/close content")
	}
}

func TestCanonicalReadRelativeFailures(t *testing.T) {
	t.Parallel()

	b, files, _ := newBrowser(t)
	files.Rel = func(string, string) (string, error) { return "", testkit.ErrBoundary }
	if _, e := b.OpenPath("/workspace/README.md"); e == nil {
		t.Fatal("open relative failure")
	}
	if _, e := b.ReadDirectory("/workspace"); e == nil {
		t.Fatal("directory relative failure")
	}
}

func TestViewerOpenDirectoryUsesRootedRelativePath(t *testing.T) {
	t.Parallel()

	browser, files, _ := newBrowser(t)
	directory, err := browser.OpenDirectory(browser.Root())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := directory.ReadDir(1); err != nil {
		t.Fatal(err)
	}
	if err := directory.Close(); err != nil {
		t.Fatal(err)
	}
	files.Rel = func(string, string) (string, error) { return "", testkit.ErrBoundary }
	if _, err := browser.OpenDirectory(browser.Root()); err == nil {
		t.Fatal("relative path failure was ignored")
	}
}
