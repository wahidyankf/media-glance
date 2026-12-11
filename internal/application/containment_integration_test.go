//go:build integration

package application_test

import (
	"io"
	"os"
	"path/filepath"
	"testing"

	"github.com/wahidyankf/media-glance/internal/adapters/out/fsworkspace"
	"github.com/wahidyankf/media-glance/internal/application"
	"github.com/wahidyankf/media-glance/internal/testkit"
)

func TestCanonicalFileRetargetBeforeOpenStaysWithinRoot(t *testing.T) {
	browser := realBrowser(t)
	name := filepath.Join(browser.Root(), "file.md")
	if e := os.WriteFile(name, []byte("safe workspace content"), 0o600); e != nil {
		t.Fatal(e)
	}
	outside := filepath.Join(t.TempDir(), "outside.md")
	if e := os.WriteFile(outside, []byte("outside secret fixture"), 0o600); e != nil {
		t.Fatal(e)
	}
	canonical, _, err := browser.Resolve("file.md")
	if err != nil {
		t.Fatal(err)
	}
	if renameErr := os.Rename(name, name+".old"); renameErr != nil {
		t.Fatal(renameErr)
	}
	if symlinkErr := os.Symlink(outside, name); symlinkErr != nil {
		t.Fatal(symlinkErr)
	}
	file, err := browser.OpenPath(canonical)
	if err == nil {
		data, readErr := io.ReadAll(file)
		closeErr := file.Close()
		t.Fatalf("escaped rooted open: data=%q read=%v close=%v", data, readErr, closeErr)
	}
}

func TestCanonicalDirectoryRetargetBeforeReadStaysWithinRoot(t *testing.T) {
	browser := realBrowser(t)
	directory := filepath.Join(browser.Root(), "docs")
	if e := os.Mkdir(directory, 0o700); e != nil {
		t.Fatal(e)
	}
	outside := t.TempDir()
	if e := os.WriteFile(filepath.Join(outside, "secret.txt"), []byte("secret"), 0o600); e != nil {
		t.Fatal(e)
	}
	canonical, _, e := browser.Resolve("docs")
	if e != nil {
		t.Fatal(e)
	}
	if e := os.Rename(directory, directory+".old"); e != nil {
		t.Fatal(e)
	}
	if e := os.Symlink(outside, directory); e != nil {
		t.Fatal(e)
	}
	if entries, e := browser.ReadDirectory(canonical); e == nil {
		t.Fatalf("escaped rooted directory: %v", entries)
	}
}

// realBrowser returns a browser over a fresh workspace on the host file system.
func realBrowser(t *testing.T) *application.Browser {
	t.Helper()
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	files, err := fsworkspace.NewOpener(fsworkspace.System()).Open(root)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := files.Close(); err != nil {
			t.Error(err)
		}
	})
	deps := application.BrowseDeps{
		Paths: fsworkspace.NewPaths(fsworkspace.SystemPaths()), Render: testkit.Renderer{}, Clock: &testkit.Clock{}, Diag: &testkit.Diag{},
	}
	return application.NewBrowser(root, files, deps)
}
