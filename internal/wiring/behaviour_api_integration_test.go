//go:build integration

package wiring_test

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

// behaviourAPIStart serves a real viewer over a loopback socket for a fresh workspace root.
// Its stop route closes the real server, as the production stop does.
func behaviourAPIStart(t *testing.T, host *testHost) (*viewer, string) {
	t.Helper()
	return behaviourAPIStartIn(t, host, t.TempDir())
}

func behaviourAPIStartIn(t *testing.T, host *testHost, root string) (*viewer, string) {
	t.Helper()
	// Ports come from a pool that earlier tests reuse. An idle connection left to a
	// closed server would fail the next POST, which is never retried, so drop them first.
	http.DefaultClient.CloseIdleConnections()
	canonical, err := filepath.EvalSymlinks(root)
	if err != nil {
		t.Fatal(err)
	}
	listener, port, err := boundPort(host)
	if err != nil {
		t.Fatal(err)
	}
	record, err := host.newRecord(canonical, port, os.Getpid(), "")
	if err != nil {
		t.Fatal(err)
	}
	storage, err := host.openWorkspace(canonical)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := storage.Close(); err != nil {
			t.Error(err)
		}
	})
	view := &viewer{host: host, root: canonical, files: storage, record: record}
	server := &http.Server{Handler: view, ReadHeaderTimeout: 5 * time.Second}
	var closeOnce sync.Once
	closeServer := func() error {
		var err error
		closeOnce.Do(func() { err = server.Close() })
		return err
	}
	view.stop = func() {
		if err := closeServer(); err != nil {
			host.Stderr.Println("stop close:", err)
		}
	}
	done := make(chan error, 1)
	go func() { done <- server.Serve(listener) }()
	t.Cleanup(func() {
		if err := closeServer(); err != nil {
			t.Error(err)
		}
		if err := <-done; !errors.Is(err, http.ErrServerClosed) {
			t.Error(err)
		}
	})
	return view, record.URL
}

// behaviourAPIDo sends one request over the loopback socket and returns its response and body.
func behaviourAPIDo(t *testing.T, method, target string, client *http.Client) (fetched, []byte) {
	t.Helper()
	req, err := http.NewRequestWithContext(t.Context(), method, target, nil)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if closeErr := resp.Body.Close(); closeErr != nil {
			t.Error(closeErr)
		}
	}()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatal(err)
	}
	return fetched{StatusCode: resp.StatusCode, Header: resp.Header}, body
}

func behaviourAPIGet(t *testing.T, target string) (fetched, []byte) {
	t.Helper()
	return behaviourAPIDo(t, http.MethodGet, target, http.DefaultClient)
}

// behaviourAPIWrite writes a workspace file, creating its folder first.
func behaviourAPIWrite(t *testing.T, root, name, content string) {
	t.Helper()
	path := filepath.Join(root, filepath.FromSlash(name))
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
}

// @scenario specs/behaviours/http-api.feature: The info route returns the ready record with the viewer URL
func TestBehaviourAPIServedInfoRouteReturnsReadyRecord(t *testing.T) {
	host := newTestHost(t)
	view, address := behaviourAPIStart(t, host)
	resp, body := behaviourAPIGet(t, address+"api/info")
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status %d: %s", resp.StatusCode, body)
	}
	var record readyRecord
	behaviourAPIDecode(t, body, &record)
	if record.Root != view.root || record.Port != view.record.Port {
		t.Fatalf("record names root %q and port %d", record.Root, record.Port)
	}
	if !strings.Contains(record.URL, "/v/"+view.record.Token+"/") {
		t.Fatalf("url %q lacks the token path", record.URL)
	}
}

// @scenario specs/behaviours/http-api.feature: The tree route lists the entries of a folder
func TestBehaviourAPIServedTreeRouteListsFolderEntries(t *testing.T) {
	host := newTestHost(t)
	view, address := behaviourAPIStart(t, host)
	behaviourAPIWrite(t, view.root, "docs/guide.md", "# Guide\n")
	behaviourAPIWrite(t, view.root, "docs/notes.txt", "notes\n")
	resp, body := behaviourAPIGet(t, address+"api/tree?path=docs")
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status %d", resp.StatusCode)
	}
	var tree struct {
		Entries []treeEntry `json:"entries"`
	}
	behaviourAPIDecode(t, body, &tree)
	kinds := map[string]string{}
	for _, entry := range tree.Entries {
		kinds[entry.Path] = entry.Kind
	}
	for _, path := range []string{"docs/guide.md", "docs/notes.txt"} {
		if kinds[path] != "file" {
			t.Fatalf("entry %s has kind %q in %s", path, kinds[path], body)
		}
	}
}

// @scenario specs/behaviours/http-api.feature: The tree route answers 404 for a folder that is unavailable
func TestBehaviourAPIServedTreeRouteAnswers404(t *testing.T) {
	host := newTestHost(t)
	view, address := behaviourAPIStart(t, host)
	behaviourAPIWrite(t, view.root, "guide.md", "# Guide\n")
	for _, path := range []string{"missing", "guide.md", "../outside"} {
		resp, body := behaviourAPIGet(t, address+"api/tree?path="+url.QueryEscape(path))
		if resp.StatusCode != http.StatusNotFound || strings.TrimSpace(string(body)) != "directory is unavailable" {
			t.Fatalf("%s: status %d body %q", path, resp.StatusCode, body)
		}
	}
}

// @scenario specs/behaviours/http-api.feature: The tree route answers 403 for a folder that cannot be read
func TestBehaviourAPIServedTreeRouteAnswers403(t *testing.T) {
	host := newTestHost(t)
	view, address := behaviourAPIStart(t, host)
	if err := os.Mkdir(filepath.Join(view.root, "docs"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(filepath.Join(view.root, "docs"), 0); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := os.Chmod(filepath.Join(view.root, "docs"), 0o700); err != nil { //nolint:gosec // G302: a directory needs its search bit
			t.Error(err)
		}
	})
	resp, body := behaviourAPIGet(t, address+"api/tree?path=docs")
	if resp.StatusCode != http.StatusForbidden || strings.TrimSpace(string(body)) != "cannot read directory" {
		t.Fatalf("status %d body %q", resp.StatusCode, body)
	}
}

// @scenario specs/behaviours/http-api.feature: The file route returns the details and content of a file
func TestBehaviourAPIServedFileRouteReturnsDetailsAndContent(t *testing.T) {
	host := newTestHost(t)
	view, address := behaviourAPIStart(t, host)
	behaviourAPIWrite(t, view.root, "guide.md", "# Guide\n\nBody.\n")
	behaviourAPIWrite(t, view.root, "main.go", "package main\n")
	for _, row := range []struct{ name, kind, field string }{
		{"guide.md", "markdown", "html"},
		{"main.go", "text", "text"},
	} {
		resp, body := behaviourAPIGet(t, address+"api/file?path="+row.name)
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("%s: status %d", row.name, resp.StatusCode)
		}
		var result map[string]any
		behaviourAPIDecode(t, body, &result)
		value, ok := result[row.field].(string)
		if result["kind"] != row.kind || result["name"] != row.name || !ok || value == "" {
			t.Fatalf("%s: %s", row.name, body)
		}
	}
}

// @scenario specs/behaviours/http-api.feature: The file route refuses a file that is unavailable or unreadable
func TestBehaviourAPIServedFileRouteRefusesUnavailableOrUnreadable(t *testing.T) {
	host := newTestHost(t)
	view, address := behaviourAPIStart(t, host)
	if err := os.Mkdir(filepath.Join(view.root, "docs"), 0o700); err != nil {
		t.Fatal(err)
	}
	behaviourAPIWrite(t, view.root, "secret.md", "# Secret\n")
	if err := os.Chmod(filepath.Join(view.root, "secret.md"), 0); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := os.Chmod(filepath.Join(view.root, "secret.md"), 0o600); err != nil {
			t.Error(err)
		}
	})
	for _, row := range []struct {
		setup, path, text string
		status            int
	}{
		{"no file named missing.md", "missing.md", "file is unavailable", http.StatusNotFound},
		{"a folder named docs", "docs", "file is unavailable", http.StatusNotFound},
		{"a file named secret.md that cannot be read", "secret.md", "cannot read file", http.StatusForbidden},
	} {
		resp, body := behaviourAPIGet(t, address+"api/file?path="+url.QueryEscape(row.path))
		if resp.StatusCode != row.status || strings.TrimSpace(string(body)) != row.text {
			t.Fatalf("%s: status %d body %q", row.setup, resp.StatusCode, body)
		}
	}
}

// @scenario specs/behaviours/http-api.feature: The file route answers 500 when a Markdown document cannot be rendered
func TestBehaviourAPIServedFileRouteAnswers500WhenRenderFails(t *testing.T) {
	host := newTestHost(t)
	view, address := behaviourAPIStart(t, host)
	behaviourAPIWrite(t, view.root, "doc.md", "# Title\n")
	// The real renderer cannot reject a document: goldmark fails only when its
	// output writer fails, and a bytes buffer does not. The renderer seam stands
	// in for that failure, and the request still crosses the real socket.
	saved := host.Markdown
	host.Markdown = func([]byte, string) (string, []string, error) { return "", nil, errBoundary }
	t.Cleanup(func() { host.Markdown = saved })
	resp, body := behaviourAPIGet(t, address+"api/file?path=doc.md")
	if resp.StatusCode != http.StatusInternalServerError || strings.TrimSpace(string(body)) != "cannot render document" {
		t.Fatalf("status %d body %q", resp.StatusCode, body)
	}
}

// @scenario specs/behaviours/http-api.feature: The raw route streams a file with its content type
func TestBehaviourAPIServedRawRouteStreamsFileWithContentType(t *testing.T) {
	host := newTestHost(t)
	view, address := behaviourAPIStart(t, host)
	for _, row := range []struct{ name, contentType string }{
		{"photo.png", "image/png"},
		{"archive.unknownext", "application/octet-stream"},
	} {
		content := "bytes of " + row.name
		behaviourAPIWrite(t, view.root, row.name, content)
		resp, body := behaviourAPIGet(t, address+"api/raw?path="+row.name)
		if resp.StatusCode != http.StatusOK || resp.Header.Get("Content-Type") != row.contentType {
			t.Fatalf("%s: status %d type %q", row.name, resp.StatusCode, resp.Header.Get("Content-Type"))
		}
		if string(body) != content {
			t.Fatalf("%s: body %q", row.name, body)
		}
	}
}

// @scenario specs/behaviours/http-api.feature: The raw route sends an attachment header when a download is requested
func TestBehaviourAPIServedRawRouteSendsAttachment(t *testing.T) {
	host := newTestHost(t)
	view, address := behaviourAPIStart(t, host)
	behaviourAPIWrite(t, view.root, "report.pdf", "%PDF-1.4\n")
	resp, _ := behaviourAPIGet(t, address+"api/raw?path=report.pdf&download=1")
	disposition := resp.Header.Get("Content-Disposition")
	if !strings.HasPrefix(disposition, "attachment;") || !strings.Contains(disposition, `filename=report.pdf`) {
		t.Fatalf("content disposition %q", disposition)
	}
}

// @scenario specs/behaviours/http-api.feature: The raw route returns only the requested byte range
func TestBehaviourAPIServedRawRouteReturnsRange(t *testing.T) {
	host := newTestHost(t)
	view, address := behaviourAPIStart(t, host)
	behaviourAPIWrite(t, view.root, "clip.bin", "0123456789")
	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, address+"api/raw?path=clip.bin", nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Range", "bytes=0-4")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatal(err)
	}
	if err := resp.Body.Close(); err != nil {
		t.Fatal(err)
	}
	if resp.StatusCode != http.StatusPartialContent || string(body) != "01234" {
		t.Fatalf("status %d body %q", resp.StatusCode, body)
	}
}

// @scenario specs/behaviours/http-api.feature: The search route returns matching entries
func TestBehaviourAPIServedSearchReturnsMatchingEntries(t *testing.T) {
	host := newTestHost(t)
	view, address := behaviourAPIStart(t, host)
	behaviourAPIWrite(t, view.root, "release-notes.md", "notes\n")
	behaviourAPIWrite(t, view.root, "changelog.md", "log\n")
	_, body := behaviourAPIGet(t, address+"api/search?q=notes")
	var result behaviourAPISearch
	behaviourAPIDecode(t, body, &result)
	listed := false
	for _, entry := range result.Entries {
		listed = listed || entry.Path == "release-notes.md"
	}
	if !listed || result.Incomplete {
		t.Fatalf("search response %s", body)
	}
}

// @scenario specs/behaviours/http-api.feature: The search route reports incomplete when more than 50 files match
func TestBehaviourAPIServedSearchReportsIncomplete(t *testing.T) {
	host := newTestHost(t)
	view, address := behaviourAPIStart(t, host)
	for index := range 51 {
		behaviourAPIWrite(t, view.root, fmt.Sprintf("match-%02d.md", index), "match\n")
	}
	_, body := behaviourAPIGet(t, address+"api/search?q=match")
	var result behaviourAPISearch
	behaviourAPIDecode(t, body, &result)
	if len(result.Entries) != 50 || !result.Incomplete {
		t.Fatalf("%d entries, incomplete %t", len(result.Entries), result.Incomplete)
	}
}

// @scenario specs/behaviours/http-api.feature: An empty search query returns no entries
func TestBehaviourAPIServedEmptySearchQueryReturnsNoEntries(t *testing.T) {
	host := newTestHost(t)
	view, address := behaviourAPIStart(t, host)
	behaviourAPIWrite(t, view.root, "notes.md", "notes\n")
	resp, body := behaviourAPIGet(t, address+"api/search?q=")
	if resp.StatusCode != http.StatusOK || !strings.Contains(string(body), `"entries":[]`) || strings.Contains(string(body), `"incomplete":true`) {
		t.Fatalf("status %d body %s", resp.StatusCode, body)
	}
}

// @scenario specs/behaviours/http-api.feature: The search route refuses a query longer than 256 characters
func TestBehaviourAPIServedSearchRefusesLongQuery(t *testing.T) {
	host := newTestHost(t)
	_, address := behaviourAPIStart(t, host)
	resp, body := behaviourAPIGet(t, address+"api/search?q="+strings.Repeat("a", 257))
	if resp.StatusCode != http.StatusBadRequest || strings.TrimSpace(string(body)) != "query is too long" {
		t.Fatalf("status %d body %q", resp.StatusCode, body)
	}
}

// @scenario specs/behaviours/http-api.feature: The search route accepts a query of exactly 256 characters
func TestBehaviourAPIServedSearchAcceptsQueryOf256(t *testing.T) {
	host := newTestHost(t)
	_, address := behaviourAPIStart(t, host)
	resp, body := behaviourAPIGet(t, address+"api/search?q="+strings.Repeat("a", 256))
	if resp.StatusCode != http.StatusOK || !strings.Contains(string(body), `"entries"`) {
		t.Fatalf("status %d body %s", resp.StatusCode, body)
	}
}

// @scenario specs/behaviours/http-api.feature: The events route refuses malformed watch directories
func TestBehaviourAPIServedEventsRefusesMalformedDirectories(t *testing.T) {
	host := newTestHost(t)
	_, address := behaviourAPIStart(t, host)
	names := make([]string, 257)
	for index := range names {
		names[index] = fmt.Sprintf("dir-%03d", index)
	}
	encoded, err := json.Marshal(names)
	if err != nil {
		t.Fatal(err)
	}
	for _, dirs := range []string{"a value that is not JSON", string(encoded)} {
		resp, body := behaviourAPIGet(t, address+"api/events?dirs="+url.QueryEscape(dirs))
		if resp.StatusCode != http.StatusBadRequest || strings.TrimSpace(string(body)) != "invalid watch directories" {
			t.Fatalf("status %d body %q", resp.StatusCode, body)
		}
	}
}

// @scenario specs/behaviours/http-api.feature: The events route refuses an absolute selected path
func TestBehaviourAPIServedEventsRefusesAbsoluteSelectedPath(t *testing.T) {
	host := newTestHost(t)
	_, address := behaviourAPIStart(t, host)
	resp, body := behaviourAPIGet(t, address+"api/events?dirs=[]&path="+url.QueryEscape("/etc/hosts"))
	if resp.StatusCode != http.StatusBadRequest || strings.TrimSpace(string(body)) != "invalid selected path" {
		t.Fatalf("status %d body %q", resp.StatusCode, body)
	}
}

// @scenario specs/behaviours/http-api.feature: The syntax stylesheet holds highlight rules for both themes
func TestBehaviourAPIServedSyntaxStylesheetHoldsBothThemes(t *testing.T) {
	host := newTestHost(t)
	_, address := behaviourAPIStart(t, host)
	resp, body := behaviourAPIGet(t, address+"syntax.css")
	if resp.StatusCode != http.StatusOK || !strings.HasPrefix(resp.Header.Get("Content-Type"), "text/css") {
		t.Fatalf("status %d type %q", resp.StatusCode, resp.Header.Get("Content-Type"))
	}
	for _, rule := range []string{`:root[data-theme="light"] .chroma`, `:root[data-theme="dark"] .chroma`} {
		if !strings.Contains(string(body), rule) {
			t.Fatalf("stylesheet lacks %s", rule)
		}
	}
}

// @scenario specs/behaviours/http-api.feature: Only GET and HEAD reach the viewer routes
func TestBehaviourAPIServedOnlyGetAndHeadReachRoutes(t *testing.T) {
	host := newTestHost(t)
	_, address := behaviourAPIStart(t, host)
	for _, row := range []struct {
		method string
		status int
	}{{http.MethodGet, 200}, {http.MethodHead, 200}, {http.MethodPost, 405}, {http.MethodDelete, 405}} {
		resp, _ := behaviourAPIDo(t, row.method, address+"api/info", http.DefaultClient)
		if resp.StatusCode != row.status {
			t.Fatalf("%s: status %d", row.method, resp.StatusCode)
		}
	}
}

// behaviourAPIStopped reports whether a fresh connection to the address is refused, as a stopped viewer refuses it.
func behaviourAPIStopped(t *testing.T, address string) bool {
	t.Helper()
	client := &http.Client{Transport: &http.Transport{DisableKeepAlives: true}}
	resp, err := get(t, client, address+"api/info")
	if err != nil {
		return true
	}
	if err := resp.Body.Close(); err != nil {
		t.Error(err)
	}
	return false
}

// @scenario specs/behaviours/http-api.feature: The stop route returns the instance and then stops the viewer
func TestBehaviourAPIServedStopRouteStopsViewer(t *testing.T) {
	host := newTestHost(t)
	view, address := behaviourAPIStart(t, host)
	resp, body := behaviourAPIDo(t, http.MethodPost, address+"api/stop", &http.Client{Transport: &http.Transport{DisableKeepAlives: true}})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status %d", resp.StatusCode)
	}
	var stop struct {
		Instance string `json:"instance"`
	}
	behaviourAPIDecode(t, body, &stop)
	if stop.Instance != view.record.Instance {
		t.Fatalf("instance %q, want %q", stop.Instance, view.record.Instance)
	}
	deadline := time.Now().Add(5 * time.Second)
	for !behaviourAPIStopped(t, address) {
		if time.Now().After(deadline) {
			t.Fatal("viewer still answers after its stop response")
		}
		time.Sleep(20 * time.Millisecond)
	}
}

// @scenario specs/behaviours/http-api.feature: The stop route refuses any method other than POST
func TestBehaviourAPIServedStopRouteRefusesOtherMethods(t *testing.T) {
	host := newTestHost(t)
	_, address := behaviourAPIStart(t, host)
	resp, body := behaviourAPIGet(t, address+"api/stop")
	if resp.StatusCode != http.StatusMethodNotAllowed || strings.TrimSpace(string(body)) != "POST required" {
		t.Fatalf("status %d body %q", resp.StatusCode, body)
	}
	// A stop that had been scheduled would fire within 30 milliseconds.
	time.Sleep(150 * time.Millisecond)
	if resp, _ := behaviourAPIGet(t, address+"api/info"); resp.StatusCode != http.StatusOK {
		t.Fatalf("viewer stopped answering: status %d", resp.StatusCode)
	}
}

// @scenario specs/behaviours/http-api.feature: Unknown names are not found and static assets match exact names
func TestBehaviourAPIServedUnknownNamesAreNotFound(t *testing.T) {
	host := newTestHost(t)
	_, address := behaviourAPIStart(t, host)
	for _, row := range []struct {
		name   string
		status int
	}{{"api/unknown", 404}, {"APP.JS", 404}, {"app.js", 200}} {
		resp, _ := behaviourAPIGet(t, address+row.name)
		if resp.StatusCode != row.status {
			t.Fatalf("%s: status %d", row.name, resp.StatusCode)
		}
	}
}
