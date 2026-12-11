//go:build integration

package wiring_test

import (
	"net/http"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestInRootSymlinkTargetsStayLive(t *testing.T) {
	host := newTestHost(t)
	view, address := fixture(t, host)
	document, image, content := linkedWatchWorkspace(t, view.root)
	reader, closeEvents := openEvents(t, http.DefaultClient, address, "docs/current.md", 8*time.Second)
	defer closeEvents()
	for index, change := range []func() error{
		func() error { return os.WriteFile(document, append(content, []byte("\nUpdated")...), 0o600) },
		func() error { return os.WriteFile(image, []byte("<svg>updated</svg>"), 0o600) },
		func() error { return os.Rename(document, filepath.Join(view.root, "source/previous.md")) },
		func() error { return os.WriteFile(document, content, 0o600) },
		func() error { return os.WriteFile(document, append(content, []byte("\nNext write")...), 0o600) },
	} {
		if err := change(); err != nil {
			t.Fatal(err)
		}
		if !awaitChange(reader) {
			t.Fatalf("symlink change %d not observed: %v", index, reader.Err())
		}
	}
}

// linkedWatchWorkspace writes a document and an image that the docs and links folders reach through symbolic
// links. It returns the document, the image, and the document's text.
func linkedWatchWorkspace(t *testing.T, root string) (string, string, []byte) {
	t.Helper()
	writeFolders(t, root, "docs", "source", "links", "assets")
	document := filepath.Join(root, "source/plan.md")
	content := []byte("# Plan\n\n![Image](../links/image.svg)")
	if err := os.WriteFile(document, content, 0o600); err != nil {
		t.Fatal(err)
	}
	image := filepath.Join(root, "assets/live.svg")
	if err := os.WriteFile(image, []byte("<svg/>"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("../source/plan.md", filepath.Join(root, "docs/current.md")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("../assets/live.svg", filepath.Join(root, "links/image.svg")); err != nil {
		t.Fatal(err)
	}
	return document, image, content
}
