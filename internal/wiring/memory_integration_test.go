//go:build integration

package wiring_test

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"runtime/pprof"
	"strings"
	"testing"
	"time"
)

// This exercises retained resources rather than RSS: Go may retain free heap
// pages after a request, but closed streams must release their watches and FDs.
func TestRepeatedRequestsAndStreamChurnReleaseResources(t *testing.T) {
	host := newTestHost(t)
	// An unregistered ephemeral listener isolates this fixture from editor/browser sessions.
	// The requests and SSE streams under test still own their sockets normally.
	view, address := fixtureWithKeepAlives(t, host, false)
	churn := churnWorkspace(t, view.root)
	transport := &http.Transport{DisableKeepAlives: true}
	churn.client = &http.Client{Transport: transport, Timeout: 5 * time.Second}
	churn.address = address
	t.Cleanup(transport.CloseIdleConnections)
	// Warm the renderer, MIME registry, HTTP pools, and runtime before measuring.
	churn.cycle(t)
	baseline := awaitMemoryResources(t, memoryResources{}, false)
	for batch := 1; batch <= 3; batch++ {
		for range 8 {
			churn.cycle(t)
		}
		settled := awaitMemoryResources(t, baseline, true)
		t.Logf("batch=%d heap=%d objects=%d goroutines=%d fsnotify=%d fds=%d; baseline heap=%d objects=%d goroutines=%d fsnotify=%d fds=%d",
			batch, settled.heap, settled.objects, settled.goroutines, settled.watchers, settled.fds,
			baseline.heap, baseline.objects, baseline.goroutines, baseline.watchers, baseline.fds)
		// A bounded allocator margin excludes runtime bookkeeping, while catching
		// per-request retained bodies or per-stream watcher graphs in this fixture.
		if settled.heap > baseline.heap+2*1024*1024 {
			t.Fatalf("retained heap grew more than 2 MiB after batch %d", batch)
		}
	}
}

// churn is the request and stream churn the memory test repeats: its client, its viewer address, the watched
// document, and the document's small and wide texts.
type churn struct {
	client      *http.Client
	address     string
	document    string
	small, wide string
}

// churnWorkspace writes the churn fixture under root: a plan document, its asset, twelve extra asset folders that
// the wide text links to, and a large text file.
func churnWorkspace(t *testing.T, root string) *churn {
	t.Helper()
	writeFolders(t, root, "docs", "assets")
	const small = "# Synthetic plan\n\n![asset](../assets/image.svg)\n\n```mermaid\ngraph TD\nA --> B\n```\n"
	var wideLinks strings.Builder
	for index := range 12 {
		dir := fmt.Sprintf("extra-%02d", index)
		writeFolders(t, root, dir)
		writeFixtureFile(t, filepath.Join(root, dir, "image.svg"), "<svg/>")
		fmt.Fprintf(&wideLinks, "\n![extra](../%s/image.svg)\n", dir)
	}
	document := filepath.Join(root, "docs/plan.md")
	writeFixtureFile(t, document, small)
	writeFixtureFile(t, filepath.Join(root, "assets/image.svg"), "<svg/>")
	// A large plain-text preview makes retaining one response per cycle exceed
	// the heap budget; tiny diagram fixtures alone would hide that regression.
	writeFixtureFile(t, filepath.Join(root, "large.txt"), strings.Repeat("synthetic text\n", 20*1024))
	return &churn{document: document, small: small, wide: small + wideLinks.String()}
}

// read fetches route, drains it, and checks that it succeeded.
func (c *churn) read(t *testing.T, route string) {
	t.Helper()
	response, err := get(t, c.client, c.address+route)
	if err != nil {
		t.Fatal(err)
	}
	_, readErr := io.Copy(io.Discard, response.Body)
	closeErr := response.Body.Close()
	if readErr != nil || closeErr != nil || response.StatusCode != http.StatusOK {
		t.Fatalf("request %s: status=%d read=%v close=%v", route, response.StatusCode, readErr, closeErr)
	}
}

// cycle reads each route once, then widens and shrinks the document's watch set over one event stream.
func (c *churn) cycle(t *testing.T) {
	t.Helper()
	for _, route := range []string{"api/tree?path=docs", "api/file?path=docs%2Fplan.md", "api/file?path=large.txt", "api/raw?path=assets%2Fimage.svg", "media.js"} {
		c.read(t, route)
	}
	scanner, closeEvents := openEvents(t, c.client, c.address, "docs/plan.md", 5*time.Second)
	defer closeEvents()
	for _, content := range []string{c.wide, c.small} {
		writeFixtureFile(t, c.document, content)
		if !awaitChange(scanner) {
			t.Fatalf("watch expansion/shrink did not invalidate: %v", scanner.Err())
		}
		c.read(t, "api/file?path=docs%2Fplan.md")
	}
}

type memoryResources struct {
	heap, objects uint64
	goroutines    int
	watchers      int
	fds           int
}

func memorySnapshot(t *testing.T) memoryResources {
	t.Helper()
	var stacks bytes.Buffer
	profile := pprof.Lookup("goroutine")
	if profile == nil {
		t.Fatal("goroutine profile is unavailable")
	}
	if err := profile.WriteTo(&stacks, 2); err != nil {
		t.Fatal(err)
	}
	watchers := 0
	for stack := range strings.SplitSeq(stacks.String(), "\n\n") {
		if strings.Contains(stack, "github.com/fsnotify/fsnotify.") {
			watchers++
		}
	}
	directory := "/proc/self/fd"
	if runtime.GOOS == "darwin" {
		directory = "/dev/fd"
	}
	// Count names without statting descriptors that another goroutine may
	// close between enumeration and metadata lookup (notably on macOS).
	folder, err := os.Open(directory)
	if err != nil {
		t.Fatal(err)
	}
	fds, readErr := folder.Readdirnames(-1)
	closeErr := folder.Close()
	if err := errors.Join(readErr, closeErr); err != nil {
		t.Fatal(err)
	}
	var stats runtime.MemStats
	runtime.ReadMemStats(&stats)
	return memoryResources{stats.HeapAlloc, stats.HeapObjects, runtime.NumGoroutine(), watchers, len(fds)}
}

func awaitMemoryResources(t *testing.T, baseline memoryResources, enforce bool) memoryResources {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	var last memoryResources
	for {
		runtime.GC()
		last = memorySnapshot(t)
		if (!enforce && last.watchers == 0) || (enforce && last.watchers <= baseline.watchers && last.fds <= baseline.fds && last.goroutines <= baseline.goroutines+1) {
			return last
		}
		if time.Now().After(deadline) {
			var stacks bytes.Buffer
			if err := pprof.Lookup("goroutine").WriteTo(&stacks, 2); err != nil {
				t.Fatal(err)
			}
			t.Fatalf("closed streams retained resources: last=%+v baseline=%+v\n%s", last, baseline, stacks.String())
		}
		time.Sleep(20 * time.Millisecond)
	}
}
