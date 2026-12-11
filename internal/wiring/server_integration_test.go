//go:build integration

package wiring_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/wahidyankf/media-glance/internal/adapters/in/httpapi"
)

func fixture(t *testing.T, host *testHost) (*viewer, string) {
	t.Helper()
	return fixtureWithKeepAlives(t, host, true)
}

func fixtureWithKeepAlives(t *testing.T, host *testHost, keepAlive bool) (*viewer, string) {
	t.Helper()
	return fixtureAt(t, host, t.TempDir(), keepAlive)
}

// fixtureAt serves the workspace at root, for tests that need a particular path.
func fixtureAt(t *testing.T, host *testHost, root string, keepAlive bool) (*viewer, string) {
	t.Helper()
	canonical, err := filepath.EvalSymlinks(root)
	if err != nil {
		t.Fatal(err)
	}
	root = canonical
	listener, port := fixtureListener(t, host, keepAlive)
	record, err := host.newRecord(root, port, os.Getpid(), "")
	if err != nil {
		t.Fatal(err)
	}
	storage, err := host.openWorkspace(root)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := storage.Close(); err != nil {
			t.Error(err)
		}
	})
	view := &viewer{host: host, root: root, files: storage, record: record, stop: func() {}}
	serveFixture(t, view, listener, keepAlive)
	return view, record.URL
}

// fixtureListener returns a listener and its port: a pool port for a kept-alive fixture, an ephemeral port
// otherwise.
func fixtureListener(t *testing.T, host *testHost, keepAlive bool) (net.Listener, int) {
	t.Helper()
	if keepAlive {
		listener, port, err := boundPort(host)
		if err != nil {
			t.Fatal(err)
		}
		return listener, port
	}
	// Resource probes do not publish a registry record and can use an
	// ephemeral port, isolated from editor/browser sessions on the pool.
	listener, err := listen(t, "tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	address, ok := listener.Addr().(*net.TCPAddr)
	if !ok {
		if closeErr := listener.Close(); closeErr != nil {
			t.Fatal(closeErr)
		}
		t.Fatal("unexpected TCP listener address")
	}
	return listener, address.Port
}

// serveFixture serves view on listener until the test ends.
func serveFixture(t *testing.T, view *viewer, listener net.Listener, keepAlive bool) {
	t.Helper()
	server := &http.Server{Handler: view, ReadHeaderTimeout: 5 * time.Second}
	server.SetKeepAlivesEnabled(keepAlive)
	done := make(chan error, 1)
	go func() { done <- server.Serve(listener) }()
	t.Cleanup(func() {
		if err := server.Close(); err != nil {
			t.Error(err)
		}
		if err := <-done; !errors.Is(err, http.ErrServerClosed) {
			t.Error(err)
		}
	})
}

func request(t *testing.T, address string) (int, []byte) {
	t.Helper()
	response, err := get(t, http.DefaultClient, address)
	if err != nil {
		t.Fatal(err)
	}
	data, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatal(err)
	}
	if err := response.Body.Close(); err != nil {
		t.Fatal(err)
	}
	return response.StatusCode, data
}

// boundPort binds the first free viewer port for a test that serves on it.
func boundPort(host *testHost) (net.Listener, int, error) {
	return httpapi.ListenPort(host.Listen)
}

func TestMediaModuleIsServedAsExecutableJavaScript(t *testing.T) {
	host := newTestHost(t)
	_, address := fixture(t, host)
	response, err := get(t, http.DefaultClient, address+"media.js")
	if err != nil {
		t.Fatal(err)
	}
	data, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatal(err)
	}
	if err := response.Body.Close(); err != nil {
		t.Fatal(err)
	}
	if response.StatusCode != http.StatusOK || !strings.Contains(response.Header.Get("Content-Type"), "javascript") || !strings.Contains(string(data), "export function mediaViewers") {
		t.Fatalf("media module status=%d type=%s", response.StatusCode, response.Header.Get("Content-Type"))
	}
	if status, _ := request(t, address+"README.md"); status != http.StatusNotFound {
		t.Fatalf("unexpected embedded frontend route status=%d", status)
	}
}

// @scenario specs/behaviours/command-line.feature: Serve opens the initial file when it is a regular file in the root
// initialFileCase is one initial file request: the file asked for, the file the viewer must select, and whether
// the workspace has a README and the file lies outside it or links outside it.
type initialFileCase struct {
	name, initial, selected  string
	readme, outside, symlink bool
}

func TestInitialFileReadinessURLSelectsContainedFile(t *testing.T) {
	for _, test := range []initialFileCase{
		{name: "nested spaces hash and unicode", initial: "plans/deep/focused #2 é.md", selected: "plans/deep/focused #2 é.md", readme: true},
		{name: "empty falls back to readme", selected: "README.md", readme: true},
		{name: "unsaved falls back to readme", initial: "missing.md", selected: "README.md", readme: true},
		{name: "outside file falls back to readme", initial: "outside.md", selected: "README.md", readme: true, outside: true},
		{name: "outside symlink falls back to readme", initial: "linked.md", selected: "README.md", readme: true, symlink: true},
		{name: "no readme opens chooser"},
		{name: "outside file without readme opens chooser", initial: "outside.md", outside: true},
	} {
		t.Run(test.name, func(t *testing.T) {
			root, initial := initialFileWorkspace(t, test)
			process := startProcessWithInitial(t, root, t.TempDir(), os.Getpid(), initial)
			address, err := url.Parse(process.ready.URL)
			if err != nil {
				t.Fatal(err)
			}
			if address.Query().Get("file") != test.selected || address.Fragment != "" {
				t.Fatalf("readiness URL did not select %q", test.selected)
			}
			address.RawQuery = ""
			checkInitialFileServed(t, address.String(), test)
			if _, err := io.WriteString(process.input, "stop\n"); err != nil {
				t.Fatal(err)
			}
			stoppedProcess(t, process)
		})
	}
}

// initialFileWorkspace builds the workspace for test and returns its root and the initial file to ask for.
func initialFileWorkspace(t *testing.T, test initialFileCase) (string, string) {
	t.Helper()
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if test.readme {
		writeFixtureFile(t, filepath.Join(root, "README.md"), "# README fallback")
	}
	initial := ""
	if test.initial != "" {
		initial = filepath.Join(root, test.initial)
	}
	switch {
	case test.outside || test.symlink:
		return root, outsideInitialFile(t, initial, test.symlink)
	case test.selected != "" && test.selected != "README.md":
		if mkdirErr := os.MkdirAll(filepath.Dir(initial), 0o700); mkdirErr != nil {
			t.Fatal(mkdirErr)
		}
		writeFixtureFile(t, initial, "# focused file contents")
	}
	return root, initial
}

// outsideInitialFile writes a file outside the workspace. It returns that file, or, when linked, initial made a
// symbolic link to it.
func outsideInitialFile(t *testing.T, initial string, linked bool) string {
	t.Helper()
	outside := filepath.Join(t.TempDir(), "outside.md")
	writeFixtureFile(t, outside, "# outside private content")
	if !linked {
		return outside
	}
	if symlinkErr := os.Symlink(outside, initial); symlinkErr != nil {
		t.Fatal(symlinkErr)
	}
	return initial
}

// writeFixtureFile writes text to path, readable only by its owner.
func writeFixtureFile(t *testing.T, path, text string) {
	t.Helper()
	if writeErr := os.WriteFile(path, []byte(text), 0o600); writeErr != nil {
		t.Fatal(writeErr)
	}
}

// checkInitialFileServed checks that the selected file is served and that an outside link is not.
func checkInitialFileServed(t *testing.T, address string, test initialFileCase) {
	t.Helper()
	if test.selected != "" {
		status, data := request(t, address+"api/file?path="+url.QueryEscape(test.selected))
		var file struct {
			Path string `json:"path"`
			HTML string `json:"html"`
		}
		if err := json.Unmarshal(data, &file); err != nil {
			t.Fatal(err)
		}
		if status != http.StatusOK || file.Path != test.selected || !strings.Contains(file.HTML, "fallback") && !strings.Contains(file.HTML, "focused file contents") {
			t.Fatalf("selected file response status=%d path=%q", status, file.Path)
		}
	}
	if test.symlink {
		if status, _ := request(t, address+"api/file?path=linked.md"); status != http.StatusNotFound {
			t.Fatalf("outside symlink accepted status=%d", status)
		}
	}
}

func TestHTTPFilesAndProtection(t *testing.T) {
	host := newTestHost(t)
	view, address := fixture(t, host)
	for name, data := range map[string]string{"README.md": "# Plan\n\n![Asset](image.svg)", "image.svg": "<svg/>", "source.html": "<script>bad()</script>", "binary.bin": "\x00\x01"} {
		writeFixtureFile(t, filepath.Join(view.root, name), data)
	}
	if err := os.Mkdir(filepath.Join(view.root, ".git"), 0o700); err != nil {
		t.Fatal(err)
	}
	if status, data := request(t, address+"api/tree?path="); status != 200 || strings.Contains(string(data), `".git"`) {
		t.Fatalf("tree %d %s", status, data)
	}
	checkPreviewKinds(t, address)
	checkForeignRequests(t, address)
	checkRawResponses(t, address)
}

// checkPreviewKinds checks each file's preview kind, the raw source of an HTML file, and that unsafe paths are not
// found.
func checkPreviewKinds(t *testing.T, address string) {
	t.Helper()
	for name, kind := range map[string]string{"README.md": "markdown", "image.svg": "image", "source.html": "text", "binary.bin": "download"} {
		status, data := request(t, address+"api/file?path="+url.QueryEscape(name))
		if status != 200 || !strings.Contains(string(data), `"kind":"`+kind+`"`) {
			t.Errorf("%s: %d %s", name, status, data)
		}
	}
	status, data := request(t, address+"api/raw?path=source.html")
	if status != 200 || string(data) != "<script>bad()</script>" {
		t.Fatalf("raw %d %s", status, data)
	}
	for _, path := range []string{"../secret", "/etc/passwd", "x\x00y"} {
		status, _ := request(t, address+"api/file?path="+url.QueryEscape(path))
		if status != 404 {
			t.Errorf("unsafe %q status=%d", path, status)
		}
	}
}

// checkForeignRequests checks that a foreign host, a foreign origin, and a wrong token are refused.
func checkForeignRequests(t *testing.T, address string) {
	t.Helper()
	for _, change := range []string{"host", "origin", "token"} {
		req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, address+"api/info", nil)
		if err != nil {
			t.Fatal(err)
		}
		switch change {
		case "host":
			req.Host = "evil.invalid"
		case "origin":
			req.Header.Set("Origin", "https://evil.invalid")
		case "token":
			req.URL.Path = "/v/wrong/api/info"
		}
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		if err := resp.Body.Close(); err != nil {
			t.Fatal(err)
		}
		if resp.StatusCode == http.StatusOK {
			t.Errorf("accepted invalid %s", change)
		}
	}
}

// checkRawResponses checks the raw file content type and a ranged raw request.
func checkRawResponses(t *testing.T, address string) {
	t.Helper()
	response, err := get(t, http.DefaultClient, address+"api/raw?path=source.html")
	if err != nil {
		t.Fatal(err)
	}
	if response.Header.Get("Content-Type") != "text/plain; charset=utf-8" {
		t.Error(response.Header)
	}
	if closeErr := response.Body.Close(); closeErr != nil {
		t.Fatal(closeErr)
	}
	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, address+"api/raw?path=README.md", nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Range", "bytes=0-4")
	response, err = http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	if response.StatusCode != http.StatusPartialContent {
		t.Errorf("Range status=%d", response.StatusCode)
	}
	if err := response.Body.Close(); err != nil {
		t.Fatal(err)
	}
}

// linkedSearchWorkspace adds a real folder, an alias of it, a link back to the root, and a link to a folder
// outside root.
func linkedSearchWorkspace(t *testing.T, root string) {
	t.Helper()
	outside := t.TempDir()
	for directory, file := range map[string]string{
		filepath.Join(root, "real"): filepath.Join(root, "real", "inside.txt"),
		outside:                     filepath.Join(outside, "secret.txt"),
	} {
		if err := os.MkdirAll(directory, 0o700); err != nil {
			t.Fatal(err)
		}
		data := "inside"
		if directory == outside {
			data = "outside"
		}
		writeFixtureFile(t, file, data)
	}
	for target, link := range map[string]string{
		filepath.Join(root, "real"): filepath.Join(root, "alias"),
		root:                        filepath.Join(root, "real", "cycle"),
		outside:                     filepath.Join(root, "outside"),
	} {
		if err := os.Symlink(target, link); err != nil {
			t.Fatal(err)
		}
	}
}

func TestFileSearchContainsSymlinksAndStopsDirectoryCycles(t *testing.T) {
	host := newTestHost(t)
	view, address := fixture(t, host)
	linkedSearchWorkspace(t, view.root)
	status, data := request(t, address+"api/search?q=inside.txt")
	if status != http.StatusOK {
		t.Fatalf("search status=%d body=%s", status, data)
	}
	var result struct {
		Entries    []searchEntry `json:"entries"`
		Incomplete bool          `json:"incomplete"`
	}
	if err := json.Unmarshal(data, &result); err != nil {
		t.Fatal(err)
	}
	if len(result.Entries) != 1 || result.Incomplete || (result.Entries[0].Path != "real/inside.txt" && result.Entries[0].Path != "alias/inside.txt") {
		t.Fatalf("contained search results=%v incomplete=%t", result.Entries, result.Incomplete)
	}
	status, data = request(t, address+"api/search?q=secret.txt")
	if status != http.StatusOK || strings.Contains(string(data), "secret.txt") {
		t.Fatalf("outside target leaked through search: status=%d body=%s", status, data)
	}
}

// writeStaleRecord publishes a record for view's port under another identity and returns it.
func writeStaleRecord(t *testing.T, host *testHost, view *viewer, state string) registryRecord {
	t.Helper()
	stale, err := host.newRecord(view.root, view.record.Port, os.Getpid(), "")
	if err != nil {
		t.Fatal(err)
	}
	if writeRecordErr := host.writeRecord(state, stale); writeRecordErr != nil {
		t.Fatal(writeRecordErr)
	}
	return stale
}

func TestRegistryLiveStaleAndUnverifiedStop(t *testing.T) {
	host := newTestHost(t)
	view, address := fixture(t, host)
	state := t.TempDir()
	if err := host.writeRecord(state, view.record); err != nil {
		t.Fatal(err)
	}
	servers, err := host.listServers(context.Background(), state)
	if err != nil || len(servers) != 1 || servers[0].URL != address {
		t.Fatalf("list=%v err=%v", servers, err)
	}
	stale := writeStaleRecord(t, host, view, state)
	if stopServerErr := host.stopServer(context.Background(), state, stale.Instance); stopServerErr == nil {
		t.Fatal("closed wrong identity")
	}
	servers, err = host.listServers(context.Background(), state)
	if err != nil || len(servers) != 1 {
		t.Fatalf("prune=%v err=%v", servers, err)
	}
	if _, statErr := os.Stat(filepath.Join(state, stale.Instance+".json")); !os.IsNotExist(statErr) {
		t.Fatalf("stale remains: %v", statErr)
	}
	checkRecordMode(t, state, view.record.Instance)
}

// checkRecordMode checks that the instance's record is readable only by its owner.
func checkRecordMode(t *testing.T, state, instance string) {
	t.Helper()
	info, err := os.Stat(filepath.Join(state, instance+".json"))
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("registry mode=%v", info.Mode())
	}
}

func TestExternalAtomicChangesSSE(t *testing.T) {
	host := newTestHost(t)
	view, address := fixture(t, host)
	for _, folder := range []string{"docs", "assets"} {
		if err := os.Mkdir(filepath.Join(view.root, folder), 0o700); err != nil {
			t.Fatal(err)
		}
	}
	document := filepath.Join(view.root, "docs/plan.md")
	writeFixtureFile(t, document, "![Image](../assets/a.svg)")
	writeFixtureFile(t, filepath.Join(view.root, "assets/a.svg"), "<svg/>")
	reader, closeEvents := openEvents(t, http.DefaultClient, address, "docs/plan.md", 8*time.Second)
	defer closeEvents()
	for index, change := range atomicChanges(view.root, document) {
		if err := change(); err != nil {
			t.Fatal(err)
		}
		t.Logf("awaiting change %d", index)
		if !awaitChange(reader) {
			t.Fatalf("SSE ended: %v", reader.Err())
		}
	}
}

// atomicChanges returns the external changes, in order, that must each reach the event stream: an asset write,
// an atomic replacement, folder renames and replacements, and a removal.
func atomicChanges(root, document string) []func() error {
	return []func() error{
		func() error {
			return os.WriteFile(filepath.Join(root, "assets/a.svg"), []byte("<svg>changed</svg>"), 0o600)
		},
		func() error {
			temp := filepath.Join(root, "docs/.replacement")
			if err := os.WriteFile(temp, []byte("# Updated"), 0o600); err != nil {
				return err
			}
			return os.Rename(temp, document)
		},
		func() error { return os.Rename(filepath.Join(root, "docs"), filepath.Join(root, "previous")) },
		func() error {
			if err := os.Mkdir(filepath.Join(root, "docs"), 0o700); err != nil {
				return err
			}
			return os.WriteFile(document, []byte("# Restored"), 0o600)
		},
		func() error { return os.WriteFile(document, []byte("# After replacement"), 0o600) },
		func() error {
			// Replace the directory within one debounce window: the desired
			// watch paths are unchanged, but their inodes and children differ.
			if err := os.Rename(filepath.Join(root, "docs"), filepath.Join(root, "previous-again")); err != nil {
				return err
			}
			if err := os.Mkdir(filepath.Join(root, "docs"), 0o700); err != nil {
				return err
			}
			return os.WriteFile(document, []byte("# Replaced again"), 0o600)
		},
		func() error { return os.WriteFile(document, []byte("# After immediate replacement"), 0o600) },
		func() error { return os.Remove(document) },
	}
}

func TestPortsOccupiedAndFull(t *testing.T) {
	host := newTestHost(t)
	held := holdFreePorts(t)
	defer func() {
		for _, listener := range held {
			if err := listener.Close(); err != nil {
				t.Error(err)
			}
		}
	}()
	if listener, _, err := boundPort(host); err == nil {
		if err := listener.Close(); err != nil {
			t.Error(err)
		}
		t.Fatal("full range unexpectedly allocated")
	}
	if len(held) < 2 {
		t.Fatal("range almost fully occupied by other applications: the scenario needs two free ports")
	}
	if err := held[len(held)-1].Close(); err != nil {
		t.Fatal(err)
	}
	held = held[:len(held)-1]
	checkBoundInRange(t, host)
}

// holdFreePorts listens on every free port of the range and returns the listeners.
func holdFreePorts(t *testing.T) []net.Listener {
	t.Helper()
	var held []net.Listener
	for port := 57300; port <= 57399; port++ {
		listener, err := listen(t, "tcp4", fmt.Sprintf("127.0.0.1:%d", port))
		if err == nil {
			held = append(held, listener)
		} else if !isPortOccupied(err) {
			t.Fatal(err)
		}
	}
	return held
}

// checkBoundInRange checks that the host binds a port inside the range.
func checkBoundInRange(t *testing.T, host *testHost) {
	t.Helper()
	listener, port, err := boundPort(host)
	if err != nil {
		t.Fatal(err)
	}
	if port < 57300 || port > 57399 {
		t.Fatal(port)
	}
	if err := listener.Close(); err != nil {
		t.Fatal(err)
	}
}

func TestProtocolJSON(t *testing.T) {
	host := newTestHost(t)
	view, _ := fixture(t, host)
	state := t.TempDir()
	if err := host.writeRecord(state, view.record); err != nil {
		t.Fatal(err)
	}
	var output strings.Builder
	if err := host.run([]string{"list", "--state-dir", state}, io.NopCloser(strings.NewReader("")), &output); err != nil {
		t.Fatal(err)
	}
	var reply struct {
		Type    string        `json:"type"`
		Version int           `json:"version"`
		Servers []readyRecord `json:"servers"`
	}
	if err := json.Unmarshal([]byte(output.String()), &reply); err != nil {
		t.Fatal(err)
	}
	if reply.Type != "list" || reply.Version != 1 || len(reply.Servers) != 1 {
		t.Fatalf("reply=%+v", reply)
	}
}

// @scenario specs/behaviours/command-line.feature: Serve opens the initial file when it is a regular file in the root
func TestInitialFileSelectedThroughSymlinkedRoot(t *testing.T) {
	base := t.TempDir()
	target := filepath.Join(base, "target")
	link := filepath.Join(base, "link")
	if err := os.MkdirAll(filepath.Join(target, "notes"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(target, "notes", "today.md"), []byte("# Today"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(target, link); err != nil {
		t.Fatal(err)
	}
	for _, row := range []struct{ name, root, initial string }{
		{"root and initial file both through the symbolic link", link, filepath.Join(link, "notes", "today.md")},
		{"root through the symbolic link and initial file at the resolved path", link, filepath.Join(target, "notes", "today.md")},
		{"resolved root and initial file through the symbolic link", target, filepath.Join(link, "notes", "today.md")},
	} {
		t.Run(row.name, func(t *testing.T) {
			process := startProcessWithInitial(t, row.root, t.TempDir(), os.Getpid(), row.initial)
			address, err := url.Parse(process.ready.URL)
			if err != nil {
				t.Fatal(err)
			}
			if got := address.Query().Get("file"); got != "notes/today.md" {
				t.Fatalf("file=%q, want notes/today.md (url %s)", got, address)
			}
		})
	}
}

// isPortOccupied reports whether a bind failed because the port is taken.
func isPortOccupied(err error) bool { return errors.Is(err, syscall.EADDRINUSE) }
