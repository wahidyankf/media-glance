package wiring_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/wahidyankf/media-glance/internal/domain/registry"
)

var errBoundary = errors.New("injected boundary failure")

// fakeMimeType stands in for the system MIME database, which the standard
// library reads from disk on first use. It lists the types the tests assert.
func fakeMimeType(ext string) string {
	types := map[string]string{
		".css":   "text/css; charset=utf-8",
		".html":  "text/html; charset=utf-8",
		".js":    "text/javascript; charset=utf-8",
		".otf":   "font/otf",
		".png":   "image/png",
		".svg":   "image/svg+xml",
		".ttf":   "font/ttf",
		".woff2": "font/woff2",
	}
	return types[ext]
}

// fakeWatchTimer fires as soon as it is reset, so a watch stream never waits on the wall clock.
func fakeWatchTimer(time.Duration) *watchTimer {
	fired := make(chan time.Time, 1)
	return &watchTimer{
		C: fired,
		Stop: func() bool {
			select {
			case <-fired:
				return false
			default:
				return true
			}
		},
		Reset: func(time.Duration) bool {
			select {
			case fired <- time.Time{}:
			default:
			}
			return true
		},
	}
}

func fakeHost(t *testing.T, host *testHost) fstest.MapFS {
	t.Helper()
	files := fakeFiles()
	key := func(name string) string {
		name = strings.TrimPrefix(filepath.Clean(name), "/workspace")
		name = strings.TrimPrefix(name, "/")
		if name == "" {
			return "."
		}
		return name
	}
	fakeFileSystem(host, files, key)
	fakeProcess(host)
	host.OpenRoot = func(string) (workspaceFiles, error) { return &memoryWorkspace{host: host, key: key, files: files}, nil }
	return files
}

// fakeFiles returns the fake workspace every unit viewer serves.
func fakeFiles() fstest.MapFS {
	return fstest.MapFS{
		".":                {Mode: fs.ModeDir | 0o700},
		"README.md":        {Data: []byte("# Title\n![asset](assets/x.png)\n")},
		"example.py":       {Data: []byte("def greet(name):\n\treturn f\"hello, {name}\"\n")},
		"find":             {Mode: fs.ModeDir | 0o700},
		"find/foo.go":      {Data: []byte("package find\n")},
		"find/foo.go.bak":  {Data: []byte("backup")},
		"find/xfoo.go":     {Data: []byte("substring")},
		"foo.go":           {Mode: fs.ModeDir | 0o700},
		"foo.go/other.txt": {Data: []byte("path substring")},
		"docs":             {Mode: fs.ModeDir | 0o700}, "docs/a.md": {Data: []byte("hello")},
		"assets": {Mode: fs.ModeDir | 0o700}, "assets/x.png": {Data: []byte("png")},
		"z.txt": {Data: []byte("text")}, "x.html": {Data: []byte("<script>unsafe</script>")},
		"unknown": {Data: []byte{0, 1}}, "big.txt": {Data: bytes.Repeat([]byte("a"), previewLimit+1)},
		".git": {Mode: fs.ModeDir | 0o700}, "node_modules": {Mode: fs.ModeDir | 0o700},
	}
}

// fakeFileSystem points the host's file system calls at files, with key mapping a host path to a file name.
func fakeFileSystem(host *testHost, files fstest.MapFS, key func(string) string) {
	host.Eval = func(name string) (string, error) {
		if _, e := fs.Stat(files, key(name)); e != nil {
			return "", e
		}
		return filepath.Clean(name), nil
	}
	host.Stat = func(name string) (fs.FileInfo, error) { return fs.Stat(files, key(name)) }
	host.Lstat = host.Stat
	host.ReadFile = func(name string) ([]byte, error) { return fs.ReadFile(files, key(name)) }
	host.ReadDir = func(name string) ([]os.DirEntry, error) { return fs.ReadDir(files, key(name)) }
	host.open = func(name string) (io.ReadSeekCloser, error) {
		data, e := host.ReadFile(name)
		if e != nil {
			return nil, e
		}
		return &readStream{Reader: bytes.NewReader(data)}, nil
	}
	host.Mkdir = func(string, fs.FileMode) error { return nil }
	host.Chmod = func(string, fs.FileMode) error { return nil }
	host.Remove = func(string) error { return nil }
	host.Link = func(string, string) error { return nil }
	host.Temp = func(string, string) (temporaryFile, error) { return &tempStream{name: "/state/temp"}, nil }
}

// fakeProcess gives the host fixed randomness, time, identity, and streams, and timers that never fire.
func fakeProcess(host *testHost) {
	host.Random = func(b []byte) (int, error) {
		for i := range b {
			b[i] = byte(i)
		}
		return len(b), nil
	}
	host.Now = func() time.Time { return time.Unix(123, 0) }
	host.PID = func() int { return 2 }
	host.Args = nil
	host.Stdin = io.NopCloser(strings.NewReader(""))
	host.Stdout = io.Discard
	host.NewTimer = fakeWatchTimer
	host.MimeType = fakeMimeType
	host.Stderr = log.New(io.Discard, "", 0)
	host.Ticker = func(time.Duration) *time.Ticker { return &time.Ticker{C: make(chan time.Time)} }
}

type readStream struct {
	*bytes.Reader

	closeErr, errorRead error
}

func (r *readStream) Read(b []byte) (int, error) {
	if r.errorRead != nil {
		return 0, r.errorRead
	}
	return r.Reader.Read(b)
}
func (r *readStream) Close() error { return r.closeErr }

type tempStream struct {
	bytes.Buffer

	name               string
	writeErr, closeErr error
}

func (r *tempStream) Name() string { return r.name }
func (r *tempStream) Write(b []byte) (int, error) {
	if r.writeErr != nil {
		return 0, r.writeErr
	}
	return r.Buffer.Write(b)
}
func (r *tempStream) Close() error { return r.closeErr }

type errorWriter struct{}

func (errorWriter) Write([]byte) (int, error) { return 0, errBoundary }
func (errorWriter) Header() http.Header       { return make(http.Header) }
func (errorWriter) WriteHeader(int)           {}
func unitViewer(t *testing.T, host *testHost) *viewer {
	t.Helper()
	fakeHost(t, host)
	record, err := host.newRecord("/workspace", 57300, 1, "")
	if err != nil {
		t.Fatal(err)
	}
	storage, err := host.OpenRoot("/workspace")
	if err != nil {
		t.Fatal(err)
	}
	return &viewer{host: host, root: "/workspace", files: storage, record: record, stop: func() {}}
}

func unitRequest(view *viewer, method, route string) *http.Request {
	r := httptest.NewRequestWithContext(context.Background(), method, "http://127.0.0.1:57300/v/"+view.record.Token+"/"+route, nil)
	return r
}

func unitResponse(t *testing.T, view *viewer, method, route string, status int) *httptest.ResponseRecorder {
	t.Helper()
	w := httptest.NewRecorder()
	view.ServeHTTP(w, unitRequest(view, method, route))
	if w.Code != status {
		t.Fatalf("%s: status=%d body=%s", route, w.Code, w.Body.String())
	}
	return w
}

func TestResolveDecisionErrors(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	fakeHost(t, host)
	for _, name := range []string{"../x", "/abs", "bad\x00", "absent"} {
		if _, _, e := host.resolvePath("/workspace", name); e == nil {
			t.Errorf("accepted %q", name)
		}
	}
	if _, _, e := host.resolvePath("/workspace", "README.md"); e != nil {
		t.Fatal(e)
	}
	host.Eval = func(string) (string, error) { return "/outside", nil }
	if _, _, e := host.resolvePath("/workspace", "alias"); e == nil {
		t.Fatal("escaped")
	}
	host.Rel = func(string, string) (string, error) { return "", errBoundary }
	if _, _, e := host.resolvePath("/workspace", "alias"); e == nil {
		t.Fatal("relative failure")
	}
	host.Rel = filepath.Rel
	host.Eval = func(string) (string, error) { return "/workspace/x", nil }
	host.Stat = func(string) (fs.FileInfo, error) { return nil, errBoundary }
	if _, _, e := host.resolvePath("/workspace", "x"); e == nil {
		t.Fatal("stat failure")
	}
	host.Stat = func(string) (fs.FileInfo, error) { return fs.Stat(fstest.MapFS{"x": {Mode: fs.ModeNamedPipe}}, "x") }
	if _, _, e := host.resolvePath("/workspace", "x"); e == nil {
		t.Fatal("special file")
	}
}

func TestHTTPRoutingAndPreview(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	for _, route := range []string{"", "index.html", "app.js", "media.js", "start.js", "sidebar-width.js", "file-history.js", "style.css", "api/info", "api/tree", "api/tree?path=docs", "api/file?path=README.md", "api/file?path=z.txt", "api/file?path=assets/x.png", "api/file?path=unknown", "api/file?path=big.txt", "api/raw?path=x.html", "api/raw?path=unknown&download=1", "vendor/mermaid.esm.min.mjs", "vendor/chunks/mermaid.esm.min/katex-C5OPUE3Q.mjs"} {
		unitResponse(t, view, "GET", route, 200)
	}
	unitResponse(t, view, "HEAD", "api/raw?path=z.txt", 200)
	for _, route := range []string{"bad", "api/file?path=docs", "api/file?path=absent", "api/raw?path=docs", "api/raw?path=absent", "api/tree?path=z.txt", "vendor/no.js", "vendor/chunks/mermaid.esm.min/../a.mjs", "vendor/chunks/mermaid.esm.min/katex-unknown.mjs", "vendor/chunks/mermaid.esm.min/a.js", "vendor/chunks/mermaid.esm.min/no.mjs"} {
		unitResponse(t, view, "GET", route, 404)
	}
	unitResponse(t, view, "POST", "api/info", 405)
	unitResponse(t, view, "GET", "api/stop", 405)
	host.After = func(_ time.Duration, f func()) *time.Timer { f(); return nil }
	stopped := false
	view.stop = func() { stopped = true }
	unitResponse(t, view, "POST", "api/stop", 200)
	if !stopped {
		t.Fatal("stop not scheduled")
	}
	checkRequestOrigins(t, view)
}

// checkRequestOrigins checks that a foreign host or origin is refused, a loopback origin is served, and a wrong
// token is not found.
func checkRequestOrigins(t *testing.T, view *viewer) {
	t.Helper()
	r := unitRequest(view, "GET", "api/info")
	r.Host = "evil"
	recorder := httptest.NewRecorder()
	view.ServeHTTP(recorder, r)
	if recorder.Code != 403 {
		t.Fatal(recorder.Code)
	}
	r = unitRequest(view, "GET", "api/info")
	r.Header.Set("Origin", "http://evil")
	recorder = httptest.NewRecorder()
	view.ServeHTTP(recorder, r)
	if recorder.Code != 403 {
		t.Fatal(recorder.Code)
	}
	r = unitRequest(view, "GET", "api/info")
	r.Header.Set("Origin", "http://127.0.0.1:57300")
	recorder = httptest.NewRecorder()
	view.ServeHTTP(recorder, r)
	if recorder.Code != 200 {
		t.Fatal(recorder.Code)
	}
	r = unitRequest(view, "GET", "api/info")
	r.URL.Path = "/v/incorrect/api/info"
	recorder = httptest.NewRecorder()
	view.ServeHTTP(recorder, r)
	if recorder.Code != 404 {
		t.Fatal(recorder.Code)
	}
}

func TestCodeFileReturnsExactTextAndHighlightedHTML(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	response := unitResponse(t, view, "GET", "api/file?path=example.py", 200)
	var result fileResult
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	want := "def greet(name):\n\treturn f\"hello, {name}\"\n"
	if result.Kind != "text" || result.Text != want {
		t.Fatalf("kind=%q text=%q", result.Kind, result.Text)
	}
	if !strings.Contains(result.HTML, `<pre class="chroma`) || !strings.Contains(result.HTML, `<span class="`) {
		t.Fatalf("missing highlighted source HTML: %s", result.HTML)
	}
}

func TestSyntaxCSSIsServedByAuthenticatedRoute(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	response := unitResponse(t, view, "GET", "syntax.css", 200)
	css := response.Body.String()
	if !strings.Contains(response.Header().Get("Content-Type"), "text/css") ||
		!strings.Contains(css, `:root[data-theme="light"] .chroma`) ||
		!strings.Contains(css, `:root[data-theme="dark"] .chroma`) {
		t.Fatalf("invalid syntax stylesheet: type=%q body=%s", response.Header().Get("Content-Type"), css)
	}
}

func TestSyntaxCSSHandlesDisconnectedWriter(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	view.syntaxCSS(errorWriter{}, unitRequest(view, "GET", "syntax.css"))
}

func TestSyntaxCSSReturnsFailureWhenStyleGenerationFails(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	host.StyleSheet = func() ([]byte, error) { return nil, errBoundary }
	unitResponse(t, view, "GET", "syntax.css", 500)
}

func TestFileSearchRanksNamesAndPaths(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	response := unitResponse(t, view, "GET", "api/search?q=foo.go", 200)
	var result struct {
		Entries    []treeEntry `json:"entries"`
		Incomplete bool        `json:"incomplete"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	got := make([]string, len(result.Entries))
	for i, entry := range result.Entries {
		got[i] = entry.Path
	}
	want := []string{"find/foo.go", "find/foo.go.bak", "find/xfoo.go", "foo.go/other.txt"}
	if strings.Join(got, "\n") != strings.Join(want, "\n") || result.Incomplete {
		t.Fatalf("search entries=%v incomplete=%t", got, result.Incomplete)
	}
}

func TestFileSearchValidatesQueryLengthAndHandlesEmptyQuery(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	empty := unitResponse(t, view, "GET", "api/search", 200)
	if !strings.Contains(empty.Body.String(), `"entries":[]`) || !strings.Contains(empty.Body.String(), `"incomplete":false`) {
		t.Fatalf("unexpected empty query response: %s", empty.Body.String())
	}
	unitResponse(t, view, "GET", "api/search?q="+strings.Repeat("x", 257), 400)
}

func TestBundledFreeFontAssets(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	for _, name := range []string{"SourceSerif4-Regular.ttf.woff2", "SourceSerif4-Bold.ttf.woff2", "SourceSerif4-It.ttf.woff2", "SourceSerif4-BoldIt.ttf.woff2", "SourceSans3VF-Upright.otf.woff2", "SourceCodePro-Regular.ttf.woff2", "STIXTwoMath-Regular.woff2"} {
		w := unitResponse(t, view, "GET", "fonts/"+name, 200)
		if w.Header().Get("Content-Type") != "font/woff2" || !bytes.HasPrefix(w.Body.Bytes(), []byte("wOF2")) {
			t.Fatal("invalid bundled font", name)
		}
	}
	for _, name := range []string{"fonts/README.md", "fonts/SourceSerif4-LICENSE.md", "fonts/unknown.woff2"} {
		unitResponse(t, view, "GET", name, 404)
	}
}

func TestBundledFavicon(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	w := unitResponse(t, view, "GET", "favicon.svg", 200)
	if w.Header().Get("Content-Type") != "image/svg+xml" {
		t.Fatal("favicon MIME:", w.Header().Get("Content-Type"))
	}
	svg := w.Body.String()
	if !strings.Contains(svg, `viewBox="0 0 32 32"`) || !strings.Contains(svg, `#2f6a9f`) || strings.Contains(svg, "<script") || strings.Contains(svg, "href=") {
		t.Fatal("favicon must be a self-contained eye SVG")
	}
	index := unitResponse(t, view, "GET", "index.html", 200).Body.String()
	if !strings.Contains(index, `rel="icon" type="image/svg+xml" href="favicon.svg"`) {
		t.Fatal("viewer does not declare authenticated relative favicon")
	}
}

func TestHTTPBoundaryFailures(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	host.ReadDir = func(string) ([]os.DirEntry, error) { return nil, errBoundary }
	unitResponse(t, view, "GET", "api/tree", 403)
	host.open = func(string) (io.ReadSeekCloser, error) { return nil, errBoundary }
	unitResponse(t, view, "GET", "api/file?path=z.txt", 403)
	unitResponse(t, view, "GET", "api/raw?path=z.txt", 403)
	host.open = func(string) (io.ReadSeekCloser, error) {
		return &readStream{Reader: bytes.NewReader(nil), errorRead: errBoundary, closeErr: errBoundary}, nil
	}
	unitResponse(t, view, "GET", "api/file?path=z.txt", 500)
	view.ServeHTTP(&failingResponse{}, unitRequest(view, "GET", "api/info"))
	view.ServeHTTP(&failingResponse{}, unitRequest(view, "GET", ""))
	unitResponse(t, view, "GET", "vendor/chunks/mermaid.esm.min/missing.mjs", 404)
}

type failingResponse struct{}

func (*failingResponse) Header() http.Header       { return http.Header{} }
func (*failingResponse) WriteHeader(int)           {}
func (*failingResponse) Write([]byte) (int, error) { return 0, errBoundary }

// checkInvalidIdentities checks that malformed identities and records are refused.
func checkInvalidIdentities(t *testing.T, record registryRecord) {
	t.Helper()
	for _, value := range []string{"", "bad", strings.Repeat("a", 36), "01234567-0123-0123-0123-01234567890G"} {
		if registry.ValidIdentity(value) {
			t.Fatal(value)
		}
	}
	for _, change := range []func(*registryRecord){func(r *registryRecord) { r.Version = 2 }, func(r *registryRecord) { r.Token = strings.Repeat("x", 64) }, func(r *registryRecord) { r.URL = "%" }, func(r *registryRecord) { r.URL = "https://evil" }, func(r *registryRecord) { r.OwnerPID = 0 }} {
		bad := record
		change(&bad)
		if registry.Valid(bad) {
			t.Fatal("invalid record accepted")
		}
	}
}

func TestRegistryIdentityAndCreation(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	fakeHost(t, host)
	record, e := host.newRecord("/workspace", 57300, 1, "docs/file #.md")
	if e != nil || !registry.Valid(record) || !strings.Contains(record.URL, "?file=") {
		t.Fatalf("%+v %v", record, e)
	}
	checkInvalidIdentities(t, record)
	host.Random = func([]byte) (int, error) { return 0, errBoundary }
	if _, e := host.newRecord("/workspace", 57300, 1, ""); e == nil {
		t.Fatal("identity randomness")
	}
	calls := 0
	host.Random = func(b []byte) (int, error) {
		calls++
		if calls == 2 {
			return 0, errBoundary
		}
		return len(b), nil
	}
	if _, e := host.newRecord("/workspace", 57300, 1, ""); e == nil {
		t.Fatal("token randomness")
	}
}

func TestRegistryPublicationFailures(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	fakeHost(t, host)
	record, e := host.newRecord("/workspace", 57300, 1, "")
	if e != nil {
		t.Fatal(e)
	}
	if e := host.writeRecord("/state", record); e != nil {
		t.Fatal(e)
	}
	saved := host.Host
	checkStagingFailures(t, host, record)
	host.Host = saved
	host.Link = func(string, string) error { return errBoundary }
	if e := host.publishRecord("/state", record, "/temp"); e == nil {
		t.Fatal("link")
	}
	host.Host = saved
	host.Remove = func(string) error { return errBoundary }
	if e := host.publishRecord("/state", record, "/temp"); e == nil {
		t.Fatal("remove temp")
	}
	if e := host.removeRecord("/state", record.Instance); e == nil {
		t.Fatal("remove")
	}
	host.Remove = func(string) error { return os.ErrNotExist }
	if e := host.removeRecord("/state", record.Instance); e != nil {
		t.Fatal(e)
	}
}

// checkStagingFailures checks that each failing step of staging a record fails the stage. It leaves the host as
// it found it.
func checkStagingFailures(t *testing.T, host *testHost, record registryRecord) {
	t.Helper()
	saved := host.Host
	defer func() { host.Host = saved }()
	host.Mkdir = func(string, fs.FileMode) error { return errBoundary }
	if _, e := host.stageRecord("/state", record); e == nil {
		t.Fatal("mkdir")
	}
	host.Host = saved
	host.Chmod = func(string, fs.FileMode) error { return errBoundary }
	if _, e := host.stageRecord("/state", record); e == nil {
		t.Fatal("chmod")
	}
	host.Host = saved
	host.Temp = func(string, string) (temporaryFile, error) { return nil, errBoundary }
	if _, e := host.stageRecord("/state", record); e == nil {
		t.Fatal("temp")
	}
	host.Host = saved
	for _, file := range []*tempStream{{writeErr: errBoundary}, {closeErr: errBoundary}} {
		host.Temp = func(string, string) (temporaryFile, error) { return file, nil }
		if _, e := host.stageRecord("/state", record); e == nil {
			t.Fatal("write/close")
		}
	}
}

func TestRegistryReadProbeAndStop(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	files := fakeHost(t, host)
	record, err := host.newRecord("/workspace", 57300, 1, "")
	if err != nil {
		t.Fatal(err)
	}
	data, err := json.Marshal(record)
	if err != nil {
		t.Fatal(err)
	}
	files["state/"+record.Instance+".json"] = &fstest.MapFile{Data: data}
	host.Lstat = func(string) (fs.FileInfo, error) { return fs.Stat(files, "state/"+record.Instance+".json") }
	host.ReadFile = func(string) ([]byte, error) { return data, nil }
	if _, _, readRecordErr := host.readRecord(record.Instance); readRecordErr != nil {
		t.Fatal(readRecordErr)
	}
	host.Request = func(req *http.Request, _ time.Duration) (*http.Response, error) {
		tampered := data
		if strings.HasSuffix(req.URL.Path, "api/info") {
			tampered, err = json.Marshal(record.Ready)
			if err != nil {
				t.Fatal(err)
			}
		}
		return &http.Response{StatusCode: http.StatusOK, Body: &readStream{Reader: bytes.NewReader(tampered)}}, nil
	}
	if e := host.probe(context.Background(), record); e != nil {
		t.Fatal(e)
	}
	if e := host.stopServer(context.Background(), "/state", record.Instance); e != nil {
		t.Fatal(e)
	}
	checkProbeFailures(t, host, record)
	checkRecordReadFailures(t, host, record, &data)
}

// checkProbeFailures checks that a probe fails on an invalid record, a missing context, a failed request, a
// wrong identity, and a refused status, and that a stop fails on an unverified server.
func checkProbeFailures(t *testing.T, host *testHost, record registryRecord) {
	t.Helper()
	if e := host.probe(context.Background(), registryRecord{}); e == nil {
		t.Fatal("invalid probe")
	}
	var missingContext context.Context
	if e := host.probe(missingContext, record); e == nil {
		t.Fatal("nil context")
	}
	host.Request = func(*http.Request, time.Duration) (*http.Response, error) { return nil, errBoundary }
	if e := host.probe(context.Background(), record); e == nil {
		t.Fatal("request")
	}
	if e := host.stopServer(context.Background(), "/state", record.Instance); e == nil {
		t.Fatal("unverified stop")
	}
	for _, body := range []string{"invalid", `{"type":"other"}`} {
		host.Request = func(*http.Request, time.Duration) (*http.Response, error) {
			return &http.Response{StatusCode: http.StatusOK, Body: &readStream{Reader: bytes.NewReader([]byte(body)), closeErr: errBoundary}}, nil
		}
		if e := host.probe(context.Background(), record); e == nil {
			t.Fatal("identity")
		}
	}
	host.Request = func(*http.Request, time.Duration) (*http.Response, error) {
		return &http.Response{StatusCode: http.StatusForbidden, Body: io.NopCloser(strings.NewReader(""))}, nil
	}
	if e := host.probe(context.Background(), record); e == nil {
		t.Fatal("status")
	}
}

// checkRecordReadFailures checks that reading a record fails on bad JSON, an invalid record, a read failure, a
// stat failure, and a symbolic link. data is the record file the host's ReadFile returns.
func checkRecordReadFailures(t *testing.T, host *testHost, record registryRecord, data *[]byte) {
	t.Helper()
	*data = []byte("invalid")
	if _, _, e := host.readRecord(record.Instance); e == nil {
		t.Fatal("JSON")
	}
	*data = []byte(`{}`)
	if _, _, e := host.readRecord(record.Instance); e == nil {
		t.Fatal("record")
	}
	host.ReadFile = func(string) ([]byte, error) { return nil, errBoundary }
	if _, _, e := host.readRecord(record.Instance); e == nil {
		t.Fatal("read")
	}
	if e := host.stopServer(context.Background(), "/state", record.Instance); e == nil {
		t.Fatal("stop read")
	}
	host.Lstat = func(string) (fs.FileInfo, error) { return nil, errBoundary }
	if _, _, e := host.readRecord(record.Instance); e == nil {
		t.Fatal("stat")
	}
	host.Lstat = func(string) (fs.FileInfo, error) { return fs.Stat(fstest.MapFS{"x": {Mode: fs.ModeSymlink}}, "x") }
	if _, _, e := host.readRecord(record.Instance); e == nil {
		t.Fatal("symlink")
	}
}

// storeRecords writes each record into the fake state directory.
func storeRecords(t *testing.T, files fstest.MapFS, records ...registryRecord) {
	t.Helper()
	for _, value := range records {
		b, marshalErr := json.Marshal(value)
		if marshalErr != nil {
			t.Fatal(marshalErr)
		}
		files["state/"+value.Instance+".json"] = &fstest.MapFile{Data: b}
	}
}

func TestRegistryListStalenessAndStopResponses(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	files := fakeHost(t, host)
	record, err := host.newRecord("/workspace", 57300, 1, "")
	if err != nil {
		t.Fatal(err)
	}
	second := record
	second.Instance = "01234567-0123-0123-0123-012345678901"
	second.Port = 57301
	second.URL = strings.Replace(second.URL, ":57300", ":57301", 1)
	storeRecords(t, files, record, second)
	files["state/ignore"] = &fstest.MapFile{}
	files["state/invalid.json"] = &fstest.MapFile{}
	host.ReadDir = func(string) ([]os.DirEntry, error) { return fs.ReadDir(files, "state") }
	host.Lstat = func(p string) (fs.FileInfo, error) { return fs.Stat(files, strings.TrimPrefix(p, "/")) }
	host.ReadFile = func(p string) ([]byte, error) { return fs.ReadFile(files, strings.TrimPrefix(p, "/")) }
	host.Request = func(req *http.Request, _ time.Duration) (*http.Response, error) {
		ready := record.Ready
		if req.URL.Port() == "57301" {
			ready = second.Ready
		}
		b, marshalErr := json.Marshal(ready)
		if marshalErr != nil {
			t.Fatal(marshalErr)
		}
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(bytes.NewReader(b))}, nil
	}
	servers, err := host.listServers(context.Background(), "/state")
	if err != nil || len(servers) != 2 || servers[0].Port != 57300 {
		t.Fatal(servers, err)
	}
	if runErr := host.run([]string{"stop", "--state-dir", "/state", "--instance", record.Instance}, io.NopCloser(strings.NewReader("")), io.Discard); runErr != nil {
		t.Fatal(runErr)
	}
	checkStopResponses(t, host, record)
	checkListPruning(t, host)
}

// checkStopResponses checks that a stop fails when its request fails or is refused.
func checkStopResponses(t *testing.T, host *testHost, record registryRecord) {
	t.Helper()
	original := host.Request
	host.Request = func(req *http.Request, d time.Duration) (*http.Response, error) {
		if req.Method == http.MethodPost {
			return nil, errBoundary
		}
		return original(req, d)
	}
	if stopServerErr := host.stopServer(context.Background(), "/state", record.Instance); stopServerErr == nil {
		t.Fatal("close transport")
	}
	host.Request = func(req *http.Request, d time.Duration) (*http.Response, error) {
		if req.Method == http.MethodPost {
			return &http.Response{StatusCode: http.StatusForbidden, Body: &readStream{Reader: bytes.NewReader(nil), closeErr: errBoundary}}, nil
		}
		return original(req, d)
	}
	if stopServerErr := host.stopServer(context.Background(), "/state", record.Instance); stopServerErr == nil {
		t.Fatal("refused close")
	}
}

// checkListPruning checks that listing prunes both unverified records, reports a prune failure, and keeps records
// it could not read.
func checkListPruning(t *testing.T, host *testHost) {
	t.Helper()
	host.Request = func(*http.Request, time.Duration) (*http.Response, error) { return nil, errBoundary }
	pruned := 0
	host.Remove = func(string) error { pruned++; return nil }
	servers, err := host.listServers(context.Background(), "/state")
	if err != nil || len(servers) != 0 || pruned != 2 {
		t.Fatal(servers, pruned, err)
	}
	host.Remove = func(string) error { return errBoundary }
	if _, e := host.listServers(context.Background(), "/state"); e == nil {
		t.Fatal("prune error")
	}
	host.Lstat = func(string) (fs.FileInfo, error) { return nil, errBoundary }
	if _, e := host.listServers(context.Background(), "/state"); e != nil {
		t.Fatal("no bytes must not prune", e)
	}
}

func TestRegistryStageAndHTTPCleanupFailures(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	host.Mkdir = func(string, fs.FileMode) error { return errBoundary }
	if e := host.writeRecord("/state", view.record); e == nil {
		t.Fatal("stage error")
	}
	original := host.Eval
	host.Eval = func(name string) (string, error) {
		if strings.HasSuffix(name, "z.txt") {
			return "", errBoundary
		}
		return original(name)
	}
	unitResponse(t, view, "GET", "api/tree", 200)
	host.open = func(string) (io.ReadSeekCloser, error) {
		return &readStream{Reader: bytes.NewReader([]byte("text")), closeErr: errBoundary}, nil
	}
	unitResponse(t, view, "GET", "api/raw?path=README.md", 200)
}

func TestMarkdownRenderFailureResponse(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	host.Markdown = func([]byte, string) (string, []string, error) { return "", nil, errBoundary }
	unitResponse(t, view, "GET", "api/file?path=README.md", 500)
	view.watchPaths(nil, "README.md")
}

type memoryWorkspace struct {
	host     *testHost
	files    fstest.MapFS
	key      func(string) string
	closeErr error
	openDir  func(string) (fs.ReadDirFile, error)
}

func (m *memoryWorkspace) Open(name string) (io.ReadSeekCloser, error) {
	return m.host.open("/workspace/" + name)
}

func (m *memoryWorkspace) OpenDir(name string) (fs.ReadDirFile, error) {
	if m.openDir != nil {
		return m.openDir(name)
	}
	entries, err := m.host.ReadDir("/workspace/" + name)
	if err != nil {
		return nil, err
	}
	info, err := m.host.Stat("/workspace/" + name)
	if err != nil {
		return nil, err
	}
	return &memoryReadDir{entries: entries, info: info}, nil
}

func (m *memoryWorkspace) Stat(name string) (fs.FileInfo, error) {
	return m.host.Stat("/workspace/" + name)
}

func (m *memoryWorkspace) ReadDir(name string) ([]os.DirEntry, error) {
	return m.host.ReadDir("/workspace/" + name)
}
func (m *memoryWorkspace) Close() error { return m.closeErr }

type memoryReadDir struct {
	entries []os.DirEntry
	info    fs.FileInfo
	index   int
	readErr error
	onRead  func()
	onClose func() error
}

func (m *memoryReadDir) ReadDir(count int) ([]os.DirEntry, error) {
	if m.index >= len(m.entries) {
		return nil, io.EOF
	}
	end := len(m.entries)
	if count > 0 && end-m.index > count {
		end = m.index + count
	}
	entries := m.entries[m.index:end]
	m.index = end
	if m.onRead != nil {
		m.onRead()
	}
	return entries, m.readErr
}
func (m *memoryReadDir) Read([]byte) (int, error)   { return 0, fs.ErrInvalid }
func (m *memoryReadDir) Stat() (fs.FileInfo, error) { return m.info, nil }
func (m *memoryReadDir) Close() error {
	if m.onClose != nil {
		return m.onClose()
	}
	return nil
}
