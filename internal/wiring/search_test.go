package wiring_test

import (
	"context"
	"fmt"
	"github.com/wahidyankf/media-glance/internal/domain/search"
	"io/fs"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"
)

func TestSearchReturnsTopFiftyAndMarksTruncation(t *testing.T) {
	h := newTestHost(t)
	v := unitViewer(t, h)
	workspace, ok := v.files.(*memoryWorkspace)
	if !ok {
		t.Fatal("viewer workspace has unexpected type")
	}
	files := workspace.files
	files["many"] = &fstest.MapFile{Mode: fs.ModeDir | 0700}
	for index := 0; index < 51; index++ {
		files[fmt.Sprintf("many/needle-%02d.go", index)] = &fstest.MapFile{Data: []byte("package many\n")}
	}
	entries, incomplete := v.searchWorkspace(context.Background(), "needle", search.DefaultLimits(), h.Now)
	if len(entries) != search.MaxResults || !incomplete {
		t.Fatalf("entries=%d incomplete=%t", len(entries), incomplete)
	}
	if entries[0].Path != "many/needle-00.go" || entries[len(entries)-1].Path != "many/needle-49.go" {
		t.Fatalf("unexpected retained results: first=%q last=%q", entries[0].Path, entries[len(entries)-1].Path)
	}
}

func TestSearchMarksEntryAndDepthLimitsIncomplete(t *testing.T) {
	h := newTestHost(t)
	v := unitViewer(t, h)
	limits := search.DefaultLimits()
	limits.Entries = 2
	limits.Batch = 1
	entries, incomplete := v.searchWorkspace(context.Background(), "README", limits, h.Now)
	if !incomplete || len(entries) > search.MaxResults {
		t.Fatalf("entry limit entries=%v incomplete=%t", entries, incomplete)
	}
	v, _ = smallSearchViewer(t, h)
	limits = search.DefaultLimits()
	limits.Entries = 2
	limits.Batch = 1
	entries, incomplete = v.searchWorkspace(context.Background(), "a", limits, h.Now)
	if incomplete || len(entries) != 1 || entries[0].Path != "a.txt" {
		t.Fatalf("exact entry limit entries=%v incomplete=%t", entries, incomplete)
	}
	v = unitViewer(t, h)
	limits = search.DefaultLimits()
	limits.Depth = 0
	entries, incomplete = v.searchWorkspace(context.Background(), "README", limits, h.Now)
	if !incomplete || len(entries) != 1 || entries[0].Path != "README.md" {
		t.Fatalf("depth limit entries=%v incomplete=%t", entries, incomplete)
	}
}

func TestSearchRejectsInvalidLimitsAndMarksDirectoryFailuresIncomplete(t *testing.T) {
	h := newTestHost(t)
	v := unitViewer(t, h)
	empty, incomplete := v.searchWorkspace(context.Background(), "", search.DefaultLimits(), h.Now)
	if len(empty) != 0 || incomplete {
		t.Fatalf("empty query entries=%v incomplete=%t", empty, incomplete)
	}
	entries, incomplete := v.searchWorkspace(context.Background(), "README", search.Limits{}, h.Now)
	if len(entries) != 0 || !incomplete {
		t.Fatalf("invalid limits entries=%v incomplete=%t", entries, incomplete)
	}

	workspace, ok := v.files.(*memoryWorkspace)
	if !ok {
		t.Fatal("viewer workspace has unexpected type")
	}
	workspace.openDir = func(string) (fs.ReadDirFile, error) { return nil, errBoundary }
	entries, incomplete = v.searchWorkspace(context.Background(), "README", search.DefaultLimits(), h.Now)
	if len(entries) != 0 || !incomplete {
		t.Fatalf("directory open failure entries=%v incomplete=%t", entries, incomplete)
	}
}

func TestSearchMarksAlreadyCancelledContextIncomplete(t *testing.T) {
	h := newTestHost(t)
	v := unitViewer(t, h)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	entries, incomplete := v.searchWorkspace(ctx, "README", search.DefaultLimits(), h.Now)
	if len(entries) != 0 || !incomplete {
		t.Fatalf("cancelled query entries=%v incomplete=%t", entries, incomplete)
	}
}

func TestSearchMarksCloseAndEmptyBatchFailuresIncomplete(t *testing.T) {
	h := newTestHost(t)
	for _, test := range []string{"close failure", "empty batch"} {
		t.Run(test, func(t *testing.T) {
			v := unitViewer(t, h)
			workspace, ok := v.files.(*memoryWorkspace)
			if !ok {
				t.Fatal("viewer workspace has unexpected type")
			}
			info, err := h.Stat("/workspace")
			if err != nil {
				t.Fatal(err)
			}
			workspace.openDir = func(string) (fs.ReadDirFile, error) {
				if test == "empty batch" {
					return &emptyBatchDir{info: info}, nil
				}
				return &memoryReadDir{info: info, onClose: func() error { return errBoundary }}, nil
			}
			entries, incomplete := v.searchWorkspace(context.Background(), "README", search.DefaultLimits(), h.Now)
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

func smallSearchViewer(t *testing.T, h *testHost) (*viewer, fstest.MapFS) {
	t.Helper()
	v := unitViewer(t, h)
	files := fstest.MapFS{
		".":     {Mode: fs.ModeDir | 0700},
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
	h.Eval = func(name string) (string, error) {
		if _, err := fs.Stat(files, key(name)); err != nil {
			return "", err
		}
		return filepath.Clean(name), nil
	}
	h.Stat = func(name string) (fs.FileInfo, error) { return fs.Stat(files, key(name)) }
	h.ReadDir = func(name string) ([]os.DirEntry, error) { return fs.ReadDir(files, key(name)) }
	workspace, ok := v.files.(*memoryWorkspace)
	if !ok {
		t.Fatal("viewer workspace has unexpected type")
	}
	workspace.files = files
	workspace.key = key
	return v, files
}

func TestSearchHandlesCancellationTimeAndReadErrorsAndClosesStreams(t *testing.T) {
	h := newTestHost(t)
	for _, test := range []string{"cancel", "deadline", "read failure"} {
		t.Run(test, func(t *testing.T) {
			v := unitViewer(t, h)
			workspace, ok := v.files.(*memoryWorkspace)
			if !ok {
				t.Fatal("viewer workspace has unexpected type")
			}
			entries, err := h.ReadDir("/workspace")
			if err != nil {
				t.Fatal(err)
			}
			info, err := h.Stat("/workspace")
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
			now := h.Now
			if test == "deadline" {
				base := h.Now()
				calls := 0
				now = func() time.Time {
					calls++
					if calls >= 3 {
						return base.Add(search.TimeLimit)
					}
					return base
				}
			}
			results, incomplete := v.searchWorkspace(ctx, "README", search.DefaultLimits(), now)
			if !incomplete || !closed {
				t.Fatalf("results=%v incomplete=%t streamClosed=%t", results, incomplete, closed)
			}
		})
	}
}

func TestSearchExcludesSidebarDirectoriesAndUnicodeQueryLimitUsesRunes(t *testing.T) {
	h := newTestHost(t)
	v := unitViewer(t, h)
	workspace, ok := v.files.(*memoryWorkspace)
	if !ok {
		t.Fatal("viewer workspace has unexpected type")
	}
	files := workspace.files
	files[".git/secret.go"] = &fstest.MapFile{Data: []byte("secret")}
	files["node_modules/secret.go"] = &fstest.MapFile{Data: []byte("secret")}
	entries, incomplete := v.searchWorkspace(context.Background(), "secret", search.DefaultLimits(), h.Now)
	if len(entries) != 0 || incomplete {
		t.Fatalf("excluded results=%v incomplete=%t", entries, incomplete)
	}
	request := unitRequest(v, "GET", "api/search?q="+strings.Repeat("é", 256))
	response := httptest.NewRecorder()
	v.ServeHTTP(response, request)
	if response.Code != 200 {
		t.Fatalf("256 rune query returned %d", response.Code)
	}
}

func TestSearchTraversalUsesBoundedReadBatches(t *testing.T) {
	h := newTestHost(t)
	v := unitViewer(t, h)
	workspace, ok := v.files.(*memoryWorkspace)
	if !ok {
		t.Fatal("viewer workspace has unexpected type")
	}
	entries, err := h.ReadDir("/workspace")
	if err != nil {
		t.Fatal(err)
	}
	info, err := h.Stat("/workspace")
	if err != nil {
		t.Fatal(err)
	}
	readSizes := []int{}
	workspace.openDir = func(string) (fs.ReadDirFile, error) {
		return &readSizeTrackingDir{memoryReadDir: &memoryReadDir{entries: entries, info: info}, sizes: &readSizes}, nil
	}
	_, _ = v.searchWorkspace(context.Background(), "README", search.DefaultLimits(), h.Now)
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
	h := newTestHost(t)
	v := unitViewer(t, h)
	workspace, ok := v.files.(*memoryWorkspace)
	if !ok {
		t.Fatal("viewer workspace has unexpected type")
	}
	files := workspace.files
	files["pipes"] = &fstest.MapFile{Mode: fs.ModeDir | 0700}
	files["pipes/needle.fifo"] = &fstest.MapFile{Mode: fs.ModeNamedPipe | 0600}
	files["pipes/needle.go"] = &fstest.MapFile{Data: []byte("package pipes\n")}
	entries, incomplete := v.searchWorkspace(context.Background(), "needle", search.DefaultLimits(), h.Now)
	if incomplete || len(entries) != 1 || entries[0].Path != "pipes/needle.go" {
		t.Fatalf("entries=%+v incomplete=%t", entries, incomplete)
	}
}
