package wiring_test

import (
	"encoding/json"
	"fmt"
	"io"
	"mime"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"
	"testing/fstest"
	"time"
)

// behaviourAPIWorkspace returns the in-memory files that a unit viewer serves.
func behaviourAPIWorkspace(t *testing.T, view *viewer) fstest.MapFS {
	t.Helper()
	workspace, ok := view.files.(*memoryWorkspace)
	if !ok {
		t.Fatal("viewer workspace has unexpected type")
	}
	return workspace.files
}

// behaviourAPIDecode decodes a JSON body and fails the test when the body is not JSON.
func behaviourAPIDecode(t *testing.T, body []byte, into any) {
	t.Helper()
	if err := json.Unmarshal(body, into); err != nil {
		t.Fatalf("body is not JSON: %v: %s", err, body)
	}
}

// behaviourAPIText returns a plain-text response body without the newline http.Error adds.
func behaviourAPIText(w *httptest.ResponseRecorder) string {
	return strings.TrimSpace(w.Body.String())
}

type behaviourAPISearch struct {
	Entries    []searchEntry `json:"entries"`
	Incomplete bool          `json:"incomplete"`
}

// @scenario specs/behaviours/http-api.feature: The info route returns the ready record with the viewer URL
func TestBehaviourAPIInfoRouteReturnsReadyRecord(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	w := unitResponse(t, view, "GET", "api/info", 200)
	if got := w.Header().Get("Content-Type"); got != "application/json" {
		t.Fatalf("content type %q", got)
	}
	var record readyRecord
	behaviourAPIDecode(t, w.Body.Bytes(), &record)
	if record.Root != "/workspace" || record.Port != 57300 {
		t.Fatalf("record names root %q and port %d", record.Root, record.Port)
	}
	if !strings.Contains(record.URL, "/v/"+view.record.Token+"/") {
		t.Fatalf("url %q does not carry the access token path", record.URL)
	}
}

// @scenario specs/behaviours/http-api.feature: The tree route lists the entries of a folder
func TestBehaviourAPITreeRouteListsFolderEntries(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	files := behaviourAPIWorkspace(t, view)
	files["docs/guide.md"] = &fstest.MapFile{Data: []byte("# Guide\n")}
	files["docs/notes.txt"] = &fstest.MapFile{Data: []byte("notes\n")}
	w := unitResponse(t, view, "GET", "api/tree?path=docs", 200)
	var tree struct {
		Path    string      `json:"path"`
		Entries []treeEntry `json:"entries"`
	}
	behaviourAPIDecode(t, w.Body.Bytes(), &tree)
	kinds := map[string]string{}
	for _, entry := range tree.Entries {
		kinds[entry.Path] = entry.Kind
	}
	for _, path := range []string{"docs/guide.md", "docs/notes.txt"} {
		if kinds[path] != "file" {
			t.Fatalf("entry %s has kind %q in %+v", path, kinds[path], tree.Entries)
		}
	}
}

// @scenario specs/behaviours/http-api.feature: The tree route answers 404 for a folder that is unavailable
func TestBehaviourAPITreeRouteAnswers404ForUnavailableFolder(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	behaviourAPIWorkspace(t, view)["guide.md"] = &fstest.MapFile{Data: []byte("# Guide\n")}
	for _, path := range []string{"missing", "guide.md", "../outside"} {
		w := unitResponse(t, view, "GET", "api/tree?path="+url.QueryEscape(path), 404)
		if got := behaviourAPIText(w); got != "directory is unavailable" {
			t.Fatalf("%s: text %q", path, got)
		}
	}
}

// @scenario specs/behaviours/http-api.feature: The tree route answers 403 for a folder that cannot be read
func TestBehaviourAPITreeRouteAnswers403ForUnreadableFolder(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	saved := host.ReadDir
	host.ReadDir = func(name string) ([]os.DirEntry, error) {
		if name == "/workspace/docs" {
			return nil, errBoundary
		}
		return saved(name)
	}
	w := unitResponse(t, view, "GET", "api/tree?path=docs", 403)
	if got := behaviourAPIText(w); got != "cannot read directory" {
		t.Fatalf("text %q", got)
	}
}

// @scenario specs/behaviours/http-api.feature: The file route returns the details and content of a file
func TestBehaviourAPIFileRouteReturnsDetailsAndContent(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	files := behaviourAPIWorkspace(t, view)
	files["guide.md"] = &fstest.MapFile{Data: []byte("# Guide\n\nBody text.\n")}
	files["main.go"] = &fstest.MapFile{Data: []byte("package main\n")}
	rows := []struct{ name, kind, field string }{
		{"guide.md", "markdown", "html"},
		{"main.go", "text", "text"},
	}
	for _, row := range rows {
		w := unitResponse(t, view, "GET", "api/file?path="+row.name, 200)
		var result map[string]any
		behaviourAPIDecode(t, w.Body.Bytes(), &result)
		if result["kind"] != row.kind || result["name"] != row.name {
			t.Fatalf("%s: kind and name in %v", row.name, result)
		}
		value, ok := result[row.field].(string)
		if !ok || value == "" {
			t.Fatalf("%s: %s is empty in %v", row.name, row.field, result)
		}
	}
}

// @scenario specs/behaviours/http-api.feature: The file route refuses a file that is unavailable or unreadable
func TestBehaviourAPIFileRouteRefusesUnavailableOrUnreadableFile(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	rows := []struct {
		setup, path, text string
		status            int
	}{
		{"no file named missing.md", "missing.md", "file is unavailable", 404},
		{"a folder named docs", "docs", "file is unavailable", 404},
		{"a file named secret.md that cannot be read", "secret.md", "cannot read file", 403},
	}
	for _, row := range rows {
		view := unitViewer(t, host)
		behaviourAPIWorkspace(t, view)["secret.md"] = &fstest.MapFile{Data: []byte("# Secret\n")}
		saved := host.open
		host.open = func(name string) (io.ReadSeekCloser, error) {
			if name == "/workspace/secret.md" {
				return nil, errBoundary
			}
			return saved(name)
		}
		w := unitResponse(t, view, "GET", "api/file?path="+url.QueryEscape(row.path), row.status)
		if got := behaviourAPIText(w); got != row.text {
			t.Fatalf("%s: text %q", row.setup, got)
		}
	}
}

// @scenario specs/behaviours/http-api.feature: The file route answers 500 when a Markdown document cannot be rendered
func TestBehaviourAPIFileRouteAnswers500WhenRenderFails(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	behaviourAPIWorkspace(t, view)["doc.md"] = &fstest.MapFile{Data: []byte("# Title\n")}
	host.Markdown = func([]byte, string) (string, []string, error) { return "", nil, errBoundary }
	w := unitResponse(t, view, "GET", "api/file?path=doc.md", 500)
	if got := behaviourAPIText(w); got != "cannot render document" {
		t.Fatalf("text %q", got)
	}
}

// @scenario specs/behaviours/http-api.feature: The raw route streams a file with its content type
func TestBehaviourAPIRawRouteStreamsFileWithContentType(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	rows := []struct{ name, contentType string }{
		{"photo.png", "image/png"},
		{"archive.unknownext", "application/octet-stream"},
	}
	for _, row := range rows {
		view := unitViewer(t, host)
		content := "bytes of " + row.name
		behaviourAPIWorkspace(t, view)[row.name] = &fstest.MapFile{Data: []byte(content)}
		w := unitResponse(t, view, "GET", "api/raw?path="+row.name, 200)
		if got := w.Header().Get("Content-Type"); got != row.contentType {
			t.Fatalf("%s: content type %q", row.name, got)
		}
		if got := w.Body.String(); got != content {
			t.Fatalf("%s: body %q", row.name, got)
		}
	}
}

// @scenario specs/behaviours/http-api.feature: The raw route sends an attachment header when a download is requested
func TestBehaviourAPIRawRouteSendsAttachmentForDownload(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	behaviourAPIWorkspace(t, view)["report.pdf"] = &fstest.MapFile{Data: []byte("%PDF-1.4\n")}
	w := unitResponse(t, view, "GET", "api/raw?path=report.pdf&download=1", 200)
	disposition, params, err := mime.ParseMediaType(w.Header().Get("Content-Disposition"))
	if err != nil {
		t.Fatal(err)
	}
	if disposition != "attachment" || params["filename"] != "report.pdf" {
		t.Fatalf("disposition %q params %v", disposition, params)
	}
}

// @scenario specs/behaviours/http-api.feature: The raw route returns only the requested byte range
func TestBehaviourAPIRawRouteReturnsOnlyRequestedRange(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	behaviourAPIWorkspace(t, view)["clip.bin"] = &fstest.MapFile{Data: []byte("0123456789")}
	request := unitRequest(view, "GET", "api/raw?path=clip.bin")
	request.Header.Set("Range", "bytes=0-4")
	w := httptest.NewRecorder()
	view.ServeHTTP(w, request)
	if w.Code != 206 {
		t.Fatalf("status %d", w.Code)
	}
	if got := w.Body.String(); got != "01234" {
		t.Fatalf("body %q", got)
	}
}

// @scenario specs/behaviours/http-api.feature: The search route returns matching entries
func TestBehaviourAPISearchReturnsMatchingEntries(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	files := behaviourAPIWorkspace(t, view)
	files["release-notes.md"] = &fstest.MapFile{Data: []byte("notes\n")}
	files["changelog.md"] = &fstest.MapFile{Data: []byte("log\n")}
	w := unitResponse(t, view, "GET", "api/search?q=notes", 200)
	var result behaviourAPISearch
	behaviourAPIDecode(t, w.Body.Bytes(), &result)
	listed := false
	for _, entry := range result.Entries {
		listed = listed || entry.Path == "release-notes.md"
	}
	if !listed {
		t.Fatalf("release-notes.md is not listed in %+v", result.Entries)
	}
	if result.Incomplete {
		t.Fatal("incomplete is true")
	}
}

// @scenario specs/behaviours/http-api.feature: The search route reports incomplete when more than 50 files match
func TestBehaviourAPISearchReportsIncompleteAboveFifty(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	files := behaviourAPIWorkspace(t, view)
	for index := range 51 {
		files[fmt.Sprintf("match-%02d.md", index)] = &fstest.MapFile{Data: []byte("match\n")}
	}
	w := unitResponse(t, view, "GET", "api/search?q=match", 200)
	var result behaviourAPISearch
	behaviourAPIDecode(t, w.Body.Bytes(), &result)
	if len(result.Entries) != 50 {
		t.Fatalf("%d entries", len(result.Entries))
	}
	if !result.Incomplete {
		t.Fatal("incomplete is false")
	}
}

// @scenario specs/behaviours/http-api.feature: An empty search query returns no entries
func TestBehaviourAPIEmptySearchQueryReturnsNoEntries(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	behaviourAPIWorkspace(t, view)["notes.md"] = &fstest.MapFile{Data: []byte("notes\n")}
	w := unitResponse(t, view, "GET", "api/search?q=", 200)
	if !strings.Contains(w.Body.String(), `"entries":[]`) {
		t.Fatalf("body %s", w.Body.String())
	}
	var result behaviourAPISearch
	behaviourAPIDecode(t, w.Body.Bytes(), &result)
	if result.Incomplete {
		t.Fatal("incomplete is true")
	}
}

// @scenario specs/behaviours/http-api.feature: The search route refuses a query longer than 256 characters
func TestBehaviourAPISearchRefusesQueryLongerThan256(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	w := unitResponse(t, view, "GET", "api/search?q="+strings.Repeat("a", 257), 400)
	if got := behaviourAPIText(w); got != "query is too long" {
		t.Fatalf("text %q", got)
	}
}

// @scenario specs/behaviours/http-api.feature: The search route accepts a query of exactly 256 characters
func TestBehaviourAPISearchAcceptsQueryOf256(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	w := unitResponse(t, view, "GET", "api/search?q="+strings.Repeat("a", 256), 200)
	var result behaviourAPISearch
	behaviourAPIDecode(t, w.Body.Bytes(), &result)
	if result.Entries == nil {
		t.Fatalf("no search response in %s", w.Body.String())
	}
}

// @scenario specs/behaviours/http-api.feature: The events route refuses malformed watch directories
func TestBehaviourAPIEventsRefusesMalformedWatchDirectories(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	many := make([]string, 257)
	for index := range many {
		many[index] = fmt.Sprintf("dir-%03d", index)
	}
	tooMany, err := json.Marshal(many)
	if err != nil {
		t.Fatal(err)
	}
	for _, dirs := range []string{"a value that is not JSON", string(tooMany)} {
		view := unitViewer(t, host)
		w := unitResponse(t, view, "GET", "api/events?dirs="+url.QueryEscape(dirs), 400)
		if got := behaviourAPIText(w); got != "invalid watch directories" {
			t.Fatalf("text %q", got)
		}
	}
}

// @scenario specs/behaviours/http-api.feature: The events route refuses an absolute selected path
func TestBehaviourAPIEventsRefusesAbsoluteSelectedPath(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	w := unitResponse(t, view, "GET", "api/events?dirs=[]&path="+url.QueryEscape("/etc/hosts"), 400)
	if got := behaviourAPIText(w); got != "invalid selected path" {
		t.Fatalf("text %q", got)
	}
}

// @scenario specs/behaviours/http-api.feature: The syntax stylesheet holds highlight rules for both themes
func TestBehaviourAPISyntaxStylesheetHoldsBothThemes(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	w := unitResponse(t, view, "GET", "syntax.css", 200)
	if got := w.Header().Get("Content-Type"); !strings.HasPrefix(got, "text/css") {
		t.Fatalf("content type %q", got)
	}
	for _, rule := range []string{`:root[data-theme="light"] .chroma`, `:root[data-theme="dark"] .chroma`} {
		if !strings.Contains(w.Body.String(), rule) {
			t.Fatalf("stylesheet lacks rule %s", rule)
		}
	}
}

// @scenario specs/behaviours/http-api.feature: Only GET and HEAD reach the viewer routes
func TestBehaviourAPIOnlyGetAndHeadReachViewerRoutes(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	rows := []struct {
		method string
		status int
	}{{"GET", 200}, {"HEAD", 200}, {"POST", 405}, {"DELETE", 405}}
	for _, row := range rows {
		view := unitViewer(t, host)
		unitResponse(t, view, row.method, "api/info", row.status)
	}
}

// @scenario specs/behaviours/http-api.feature: The stop route returns the instance and then stops the viewer
func TestBehaviourAPIStopRouteReturnsInstanceThenStops(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	stopped := false
	view.stop = func() { stopped = true }
	var delays []time.Duration
	var scheduled func()
	host.After = func(delay time.Duration, run func()) *time.Timer {
		delays = append(delays, delay)
		scheduled = run
		return nil
	}
	w := unitResponse(t, view, "POST", "api/stop", 200)
	var body struct {
		Instance string `json:"instance"`
	}
	behaviourAPIDecode(t, w.Body.Bytes(), &body)
	if body.Instance != view.record.Instance {
		t.Fatalf("instance %q, want %q", body.Instance, view.record.Instance)
	}
	if stopped {
		t.Fatal("viewer stopped before the response was sent")
	}
	if len(delays) != 1 || delays[0] != 30*time.Millisecond || scheduled == nil {
		t.Fatalf("stop scheduled with delays %v", delays)
	}
	scheduled()
	if !stopped {
		t.Fatal("scheduled stop did not stop the viewer")
	}
}

// @scenario specs/behaviours/http-api.feature: The stop route refuses any method other than POST
func TestBehaviourAPIStopRouteRefusesOtherMethods(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	stopped := false
	view.stop = func() { stopped = true }
	scheduled := 0
	host.After = func(time.Duration, func()) *time.Timer {
		scheduled++
		return nil
	}
	w := unitResponse(t, view, "GET", "api/stop", 405)
	if got := behaviourAPIText(w); got != "POST required" {
		t.Fatalf("text %q", got)
	}
	unitResponse(t, view, "GET", "api/info", 200)
	if stopped || scheduled != 0 {
		t.Fatalf("stopped=%t scheduled=%d", stopped, scheduled)
	}
}

// @scenario specs/behaviours/http-api.feature: Unknown names are not found and static assets match exact names
func TestBehaviourAPIUnknownNamesAreNotFound(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	rows := []struct {
		name   string
		status int
	}{{"api/unknown", 404}, {"APP.JS", 404}, {"app.js", 200}}
	for _, row := range rows {
		view := unitViewer(t, host)
		unitResponse(t, view, "GET", row.name, row.status)
	}
}
