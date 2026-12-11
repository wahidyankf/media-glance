package wiring_test

import (
	"context"
	"fmt"
	"io/fs"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/wahidyankf/media-glance/internal/domain/search"
)

func TestSearchReturnsTopFiftyAndMarksTruncation(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	workspace, ok := view.files.(*memoryWorkspace)
	if !ok {
		t.Fatal("viewer workspace has unexpected type")
	}
	files := workspace.files
	files["many"] = &fstest.MapFile{Mode: fs.ModeDir | 0o700}
	for index := range 51 {
		files[fmt.Sprintf("many/needle-%02d.go", index)] = &fstest.MapFile{Data: []byte("package many\n")}
	}
	entries, incomplete := view.searchWorkspace(context.Background(), "needle", search.DefaultLimits(), host.Now)
	if len(entries) != search.MaxResults || !incomplete {
		t.Fatalf("entries=%d incomplete=%t", len(entries), incomplete)
	}
	if entries[0].Path != "many/needle-00.go" || entries[len(entries)-1].Path != "many/needle-49.go" {
		t.Fatalf("unexpected retained results: first=%q last=%q", entries[0].Path, entries[len(entries)-1].Path)
	}
}

func TestSearchMarksEntryAndDepthLimitsIncomplete(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	limits := search.DefaultLimits()
	limits.Entries = 2
	limits.Batch = 1
	entries, incomplete := view.searchWorkspace(context.Background(), "README", limits, host.Now)
	if !incomplete || len(entries) > search.MaxResults {
		t.Fatalf("entry limit entries=%v incomplete=%t", entries, incomplete)
	}
	view, _ = smallSearchViewer(t, host)
	limits = search.DefaultLimits()
	limits.Entries = 2
	limits.Batch = 1
	entries, incomplete = view.searchWorkspace(context.Background(), "a", limits, host.Now)
	if incomplete || len(entries) != 1 || entries[0].Path != "a.txt" {
		t.Fatalf("exact entry limit entries=%v incomplete=%t", entries, incomplete)
	}
	view = unitViewer(t, host)
	limits = search.DefaultLimits()
	limits.Depth = 0
	entries, incomplete = view.searchWorkspace(context.Background(), "README", limits, host.Now)
	if !incomplete || len(entries) != 1 || entries[0].Path != "README.md" {
		t.Fatalf("depth limit entries=%v incomplete=%t", entries, incomplete)
	}
}

func TestSearchRejectsInvalidLimitsAndMarksDirectoryFailuresIncomplete(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	empty, incomplete := view.searchWorkspace(context.Background(), "", search.DefaultLimits(), host.Now)
	if len(empty) != 0 || incomplete {
		t.Fatalf("empty query entries=%v incomplete=%t", empty, incomplete)
	}
	entries, incomplete := view.searchWorkspace(context.Background(), "README", search.Limits{Entries: 0, Depth: 0, Results: 0, Batch: 0, Time: 0}, host.Now)
	if len(entries) != 0 || !incomplete {
		t.Fatalf("invalid limits entries=%v incomplete=%t", entries, incomplete)
	}

	workspace, ok := view.files.(*memoryWorkspace)
	if !ok {
		t.Fatal("viewer workspace has unexpected type")
	}
	workspace.openDir = func(string) (fs.ReadDirFile, error) { return nil, errBoundary }
	entries, incomplete = view.searchWorkspace(context.Background(), "README", search.DefaultLimits(), host.Now)
	if len(entries) != 0 || !incomplete {
		t.Fatalf("directory open failure entries=%v incomplete=%t", entries, incomplete)
	}
}

func TestSearchMarksAlreadyCancelledContextIncomplete(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	entries, incomplete := view.searchWorkspace(ctx, "README", search.DefaultLimits(), host.Now)
	if len(entries) != 0 || !incomplete {
		t.Fatalf("cancelled query entries=%v incomplete=%t", entries, incomplete)
	}
}

func TestSearchMarksCloseAndEmptyBatchFailuresIncomplete(t *testing.T) {
	t.Parallel()

	for _, test := range []string{"close failure", "empty batch"} {
		t.Run(test, func(t *testing.T) {
			t.Parallel()

			host := newTestHost(t)
			view := unitViewer(t, host)
			workspace, ok := view.files.(*memoryWorkspace)
			if !ok {
				t.Fatal("viewer workspace has unexpected type")
			}
			info, err := host.Stat("/workspace")
			if err != nil {
				t.Fatal(err)
			}
			workspace.openDir = func(string) (fs.ReadDirFile, error) {
				if test == "empty batch" {
					return &emptyBatchDir{info: info}, nil
				}
				return &memoryReadDir{info: info, onClose: func() error { return errBoundary }}, nil
			}
			entries, incomplete := view.searchWorkspace(context.Background(), "README", search.DefaultLimits(), host.Now)
			if !incomplete || len(entries) != 0 {
				t.Fatalf("entries=%v incomplete=%t", entries, incomplete)
			}
		})
	}
}

type emptyBatchDir struct{ info fs.FileInfo }

func (d *emptyBatchDir) ReadDir(int) ([]os.DirEntry, error) { return nil, nil }
func (d *emptyBatchDir) Read([]byte) (int, error)           { return 0, fs.ErrInvalid }
func (d *emptyBatchDir) Stat() (fs.FileInfo, error)         { return d.info, nil }
func (d *emptyBatchDir) Close() error                       { return nil }

func smallSearchViewer(t *testing.T, host *testHost) (*viewer, fstest.MapFS) {
	t.Helper()
	view := unitViewer(t, host)
	files := fstest.MapFS{
		".":     {Mode: fs.ModeDir | 0o700},
		"a.txt": {Data: []byte("a")},
		"b.txt": {Data: []byte("b")},
	}
	key := func(name string) string {
		name = strings.TrimPrefix(filepath.Clean(name), "/workspace")
		name = strings.TrimPrefix(name, "/")
		if name == "" {
			return "."
		}
		return name
	}
	host.Eval = func(name string) (string, error) {
		if _, err := fs.Stat(files, key(name)); err != nil {
			return "", err
		}
		return filepath.Clean(name), nil
	}
	host.Stat = func(name string) (fs.FileInfo, error) { return fs.Stat(files, key(name)) }
	host.ReadDir = func(name string) ([]os.DirEntry, error) { return fs.ReadDir(files, key(name)) }
	workspace, ok := view.files.(*memoryWorkspace)
	if !ok {
		t.Fatal("viewer workspace has unexpected type")
	}
	workspace.files = files
	workspace.key = key
	return view, files
}

func TestSearchHandlesCancellationTimeAndReadErrorsAndClosesStreams(t *testing.T) {
	t.Parallel()

	for _, test := range []string{"cancel", "deadline", "read failure"} {
		t.Run(test, func(t *testing.T) {
			t.Parallel()
			searchUntilStopped(t, test)
		})
	}
}

// searchUntilStopped runs a search that is cancelled, runs out of time, or fails to read, and checks that it is
// incomplete and closes its folder stream.
func searchUntilStopped(t *testing.T, test string) {
	t.Helper()
	host := newTestHost(t)
	view := unitViewer(t, host)
	workspace, ok := view.files.(*memoryWorkspace)
	if !ok {
		t.Fatal("viewer workspace has unexpected type")
	}
	entries, err := host.ReadDir("/workspace")
	if err != nil {
		t.Fatal(err)
	}
	info, err := host.Stat("/workspace")
	if err != nil {
		t.Fatal(err)
	}
	closed := false
	var cancel context.CancelFunc
	ctx := context.Background()
	if test == "cancel" {
		ctx, cancel = context.WithCancel(ctx)
		defer cancel()
	}
	readErr := error(nil)
	if test == "read failure" {
		readErr = errBoundary
	}
	workspace.openDir = func(string) (fs.ReadDirFile, error) {
		directory := &memoryReadDir{entries: entries, info: info, readErr: readErr}
		directory.onClose = func() error { closed = true; return nil }
		if cancel != nil {
			directory.onRead = cancel
		}
		return directory, nil
	}
	results, incomplete := view.searchWorkspace(ctx, "README", search.DefaultLimits(), searchClock(host, test))
	if !incomplete || !closed {
		t.Fatalf("results=%v incomplete=%t streamClosed=%t", results, incomplete, closed)
	}
}

// searchClock returns the host clock, or for the deadline test a clock that reaches the time limit at its third
// reading.
func searchClock(host *testHost, test string) func() time.Time {
	if test != "deadline" {
		return host.Now
	}
	base := host.Now()
	calls := 0
	return func() time.Time {
		calls++
		if calls >= 3 {
			return base.Add(search.TimeLimit)
		}
		return base
	}
}

func TestSearchExcludesSidebarDirectoriesAndUnicodeQueryLimitUsesRunes(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	workspace, ok := view.files.(*memoryWorkspace)
	if !ok {
		t.Fatal("viewer workspace has unexpected type")
	}
	files := workspace.files
	files[".git/secret.go"] = &fstest.MapFile{Data: []byte("secret")}
	files["node_modules/secret.go"] = &fstest.MapFile{Data: []byte("secret")}
	entries, incomplete := view.searchWorkspace(context.Background(), "secret", search.DefaultLimits(), host.Now)
	if len(entries) != 0 || incomplete {
		t.Fatalf("excluded results=%v incomplete=%t", entries, incomplete)
	}
	request := unitRequest(view, "GET", "api/search?q="+strings.Repeat("é", 256))
	response := httptest.NewRecorder()
	view.ServeHTTP(response, request)
	if response.Code != 200 {
		t.Fatalf("256 rune query returned %d", response.Code)
	}
}

func TestSearchTraversalUsesBoundedReadBatches(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	workspace, ok := view.files.(*memoryWorkspace)
	if !ok {
		t.Fatal("viewer workspace has unexpected type")
	}
	entries, err := host.ReadDir("/workspace")
	if err != nil {
		t.Fatal(err)
	}
	info, err := host.Stat("/workspace")
	if err != nil {
		t.Fatal(err)
	}
	readSizes := []int{}
	workspace.openDir = func(string) (fs.ReadDirFile, error) {
		return &readSizeTrackingDir{memoryReadDir: &memoryReadDir{entries: entries, info: info}, sizes: &readSizes}, nil
	}
	_, _ = view.searchWorkspace(context.Background(), "README", search.DefaultLimits(), host.Now)
	if len(readSizes) == 0 {
		t.Fatal("directory was not read")
	}
	for _, size := range readSizes {
		if size <= 0 || size > search.BatchSize {
			t.Fatalf("unbounded directory read size %d", size)
		}
	}
}

type readSizeTrackingDir struct {
	*memoryReadDir

	sizes *[]int
}

func (d *readSizeTrackingDir) ReadDir(n int) ([]os.DirEntry, error) {
	*d.sizes = append(*d.sizes, n)
	return d.memoryReadDir.ReadDir(n)
}

func TestSearchSkipsNonRegularEntries(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	workspace, ok := view.files.(*memoryWorkspace)
	if !ok {
		t.Fatal("viewer workspace has unexpected type")
	}
	files := workspace.files
	files["pipes"] = &fstest.MapFile{Mode: fs.ModeDir | 0o700}
	files["pipes/needle.fifo"] = &fstest.MapFile{Mode: fs.ModeNamedPipe | 0o600}
	files["pipes/needle.go"] = &fstest.MapFile{Data: []byte("package pipes\n")}
	entries, incomplete := view.searchWorkspace(context.Background(), "needle", search.DefaultLimits(), host.Now)
	if incomplete || len(entries) != 1 || entries[0].Path != "pipes/needle.go" {
		t.Fatalf("entries=%+v incomplete=%t", entries, incomplete)
	}
}
