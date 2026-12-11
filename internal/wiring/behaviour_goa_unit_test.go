package wiring_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"syscall"
	"testing"
	"testing/fstest"
	"time"
)

// goaRun is what one pass through the command line printed and exited with.
type goaRun struct {
	stdout, stderr string
	code           int
}

// goaCLI runs the command line as main does, with the host double the test set up.
func goaCLI(h *testHost, args []string, stdin string) goaRun {
	var stdout, stderr bytes.Buffer
	code := 0
	h.Args = args
	h.Stdin = io.NopCloser(strings.NewReader(stdin))
	h.Stdout = &stdout
	h.Stderr = log.New(&stderr, "", 0)
	h.exit = func(status int) { code = status }
	h.main()
	return goaRun{stdout.String(), stderr.String(), code}
}

// goaViewer returns a viewer over an empty in-memory workspace; the caller fills the returned map.
func goaViewer(t *testing.T, h *testHost) (*viewer, fstest.MapFS) {
	t.Helper()
	files := fakeHost(t, h)
	clear(files)
	record, err := h.newRecord("/workspace", 57300, 1, "")
	if err != nil {
		t.Fatal(err)
	}
	storage, err := h.OpenRoot("/workspace")
	if err != nil {
		t.Fatal(err)
	}
	return &viewer{h: h, root: "/workspace", files: storage, record: record, stop: func() {}}, files
}

// goaGet serves one request for the route under the viewer's access token.
func goaGet(v *viewer, route string) *httptest.ResponseRecorder {
	w := httptest.NewRecorder()
	v.ServeHTTP(w, unitRequest(v, http.MethodGet, route))
	return w
}

// goaRecord builds a registry record owned by process 1; seed makes its identity and token unique.
func goaRecord(t *testing.T, h *testHost, port int, seed byte, initial string) registryRecord {
	t.Helper()
	saved := h.Random
	defer func() { h.Random = saved }()
	h.Random = func(b []byte) (int, error) {
		for i := range b {
			b[i] = seed + byte(i)
		}
		return len(b), nil
	}
	record, err := h.newRecord("/workspace", port, 1, initial)
	if err != nil {
		t.Fatal(err)
	}
	return record
}

// goaState is a registry directory held in memory, with the names the run removed from it.
type goaState struct {
	files   fstest.MapFS
	removed []string
}

// goaUseState serves the registry reads and removals of the run from memory.
func goaUseState(t *testing.T, h *testHost, records ...registryRecord) *goaState {
	t.Helper()
	state := &goaState{files: fstest.MapFS{}}
	for _, record := range records {
		data, err := json.Marshal(record)
		if err != nil {
			t.Fatal(err)
		}
		state.files[record.Instance+".json"] = &fstest.MapFile{Data: data}
	}
	h.ReadDir = func(string) ([]os.DirEntry, error) { return fs.ReadDir(state.files, ".") }
	h.Lstat = func(name string) (fs.FileInfo, error) { return fs.Stat(state.files, filepath.Base(name)) }
	h.ReadFile = func(name string) ([]byte, error) { return fs.ReadFile(state.files, filepath.Base(name)) }
	h.Remove = func(name string) error {
		state.removed = append(state.removed, name)
		delete(state.files, filepath.Base(name))
		return nil
	}
	return state
}

// goaFleet records which servers answer, and which ones were asked to stop.
type goaFleet struct {
	answering map[string]bool
	stopped   []string
}

// goaUseFleet sends every probe and close request to the records, as loopback sockets would.
func goaUseFleet(h *testHost, records []registryRecord, fleet *goaFleet) {
	h.Request = func(request *http.Request, _ time.Duration) (*http.Response, error) {
		for _, record := range records {
			prefix := fmt.Sprintf("http://127.0.0.1:%d/v/%s/", record.Port, record.Token)
			if !strings.HasPrefix(request.URL.String(), prefix) {
				continue
			}
			if !fleet.answering[record.Instance] {
				return nil, errBoundary
			}
			var body any = record.Ready
			switch {
			case request.Method == http.MethodGet && strings.HasSuffix(request.URL.Path, "/api/info"):
			case request.Method == http.MethodPost && strings.HasSuffix(request.URL.Path, "/api/stop"):
				fleet.stopped = append(fleet.stopped, record.Instance)
				body = map[string]string{"instance": record.Instance}
			default:
				return nil, errBoundary
			}
			data, err := json.Marshal(body)
			if err != nil {
				return nil, err
			}
			return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(bytes.NewReader(data))}, nil
		}
		return nil, errBoundary
	}
}

// goaServe is a serve run on the workspace whose startup probe answers with the record that run makes.
type goaServe struct {
	files    fstest.MapFS
	expected registryRecord
	probes   []string
}

func goaServeSetup(t *testing.T, h *testHost, initial string) *goaServe {
	t.Helper()
	setup := &goaServe{files: fakeHost(t, h), expected: goaRecord(t, h, 57300, 0, initial)}
	h.Kill = func(int, syscall.Signal) error { return nil }
	h.Listen = func(string, string) (net.Listener, error) { return &memoryListener{done: make(chan struct{})}, nil }
	h.Notify = func(parent context.Context, _ ...os.Signal) (context.Context, context.CancelFunc) {
		return context.WithCancel(parent)
	}
	h.Request = func(request *http.Request, _ time.Duration) (*http.Response, error) {
		setup.probes = append(setup.probes, request.URL.String())
		data, err := json.Marshal(setup.expected.Ready)
		if err != nil {
			return nil, err
		}
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(bytes.NewReader(data))}, nil
	}
	return setup
}

// goaServeArgs is the serve command for the workspace, owned by process 1, with extra flags.
func goaServeArgs(extra ...string) []string {
	return append([]string{"serve", "--state-dir", "/state", "--root", "/workspace", "--owner-pid", "1"}, extra...)
}

// goaReadyLine decodes the ready record that serve printed.
func goaReadyLine(t *testing.T, stdout string) readyRecord {
	t.Helper()
	var ready readyRecord
	if err := json.Unmarshal([]byte(stdout), &ready); err != nil {
		t.Fatalf("stdout %q: %v", stdout, err)
	}
	return ready
}

// goaWatches reports whether a notify call registered the signal.
func goaWatches(signals []os.Signal, want os.Signal) bool {
	for _, signal := range signals {
		if signal == want {
			return true
		}
	}
	return false
}

// goaDirective returns the sources of one directive of a Content-Security-Policy header.
func goaDirective(policy, name string) string {
	for _, part := range strings.Split(policy, ";") {
		fields := strings.Fields(part)
		if len(fields) > 0 && fields[0] == name {
			return strings.Join(fields[1:], " ")
		}
	}
	return ""
}

// @scenario specs/behaviours/command-line.feature: Version prints the version and protocol as JSON
func TestGoaUnitVersionPrintsJSON(t *testing.T) {
	h := newTestHost(t)
	fakeHost(t, h)
	got := goaCLI(h, []string{"version", "--json"}, "")
	var reply map[string]any
	if err := json.Unmarshal([]byte(got.stdout), &reply); err != nil {
		t.Fatal(err)
	}
	if got.code != 0 || got.stderr != "" || len(reply) != 2 || reply["version"] != "v0.6.0" || reply["protocol"] != float64(1) {
		t.Fatalf("%+v reply=%v", got, reply)
	}
}

// @scenario specs/behaviours/command-line.feature: Version is refused without the json flag
func TestGoaUnitVersionNeedsJSONFlag(t *testing.T) {
	h := newTestHost(t)
	fakeHost(t, h)
	for _, args := range [][]string{{"version"}, {"version", "--json", "extra"}} {
		got := goaCLI(h, args, "")
		if got.stdout != "" || got.stderr != "media viewer: version requires --json\n" || got.code != 1 {
			t.Fatalf("%v: %+v", args, got)
		}
	}
}

// @scenario specs/behaviours/command-line.feature: No arguments prints the usage message
func TestGoaUnitNoArgumentsPrintsUsage(t *testing.T) {
	h := newTestHost(t)
	fakeHost(t, h)
	got := goaCLI(h, nil, "")
	if got.stdout != "" || got.stderr != "media viewer: usage: media-glance serve|list|stop|version\n" || got.code != 1 {
		t.Fatalf("%+v", got)
	}
}

// @scenario specs/behaviours/command-line.feature: An unknown subcommand is refused and named
func TestGoaUnitUnknownSubcommandIsNamed(t *testing.T) {
	h := newTestHost(t)
	fakeHost(t, h)
	got := goaCLI(h, []string{"frobnicate", "--state-dir", "/var/tmp/state"}, "")
	if got.stdout != "" || got.stderr != "media viewer: unknown command \"frobnicate\"\n" || got.code != 1 {
		t.Fatalf("%+v", got)
	}
}

// @scenario specs/behaviours/command-line.feature: Commands other than version need an absolute state directory
func TestGoaUnitCommandsNeedAbsoluteStateDirectory(t *testing.T) {
	h := newTestHost(t)
	fakeHost(t, h)
	want := "media viewer: state-dir must be absolute; unexpected positional arguments are forbidden\n"
	for _, args := range [][]string{
		{"list", "--state-dir", "relative/state"},
		{"serve", "--state-dir", "relative/state"},
		{"list", "--state-dir", "/var/tmp/state", "extra"},
	} {
		if got := goaCLI(h, args, ""); got.stderr != want || got.code != 1 || got.stdout != "" {
			t.Fatalf("%v: %+v", args, got)
		}
	}
}

// @scenario specs/behaviours/command-line.feature: A failed command reports its error on stderr and exits with status 1
func TestGoaUnitFailedCommandReportsOnStderr(t *testing.T) {
	h := newTestHost(t)
	fakeHost(t, h)
	for _, row := range []struct {
		args    []string
		message string
	}{
		{[]string{"version"}, "version requires --json"},
		{[]string{"stop", "--state-dir", "/var/tmp/state", "--instance", "not-an-id"}, "instance must be a valid server identity"},
	} {
		got := goaCLI(h, row.args, "")
		if got.stdout != "" || got.stderr != "media viewer: "+row.message+"\n" || got.code != 1 {
			t.Fatalf("%v: %+v", row.args, got)
		}
	}
}

// @scenario specs/behaviours/command-line.feature: List prints the verified servers as JSON sorted by port
func TestGoaUnitListSortsVerifiedServersByPort(t *testing.T) {
	h := newTestHost(t)
	fakeHost(t, h)
	high := goaRecord(t, h, 57305, 1, "")
	low := goaRecord(t, h, 57301, 2, "")
	fleet := &goaFleet{answering: map[string]bool{high.Instance: true, low.Instance: true}}
	goaUseFleet(h, []registryRecord{high, low}, fleet)
	goaUseState(t, h, high, low)
	got := goaCLI(h, []string{"list", "--state-dir", "/state"}, "")
	var reply struct {
		Type    string           `json:"type"`
		Version int              `json:"version"`
		Servers []map[string]any `json:"servers"`
	}
	if err := json.Unmarshal([]byte(got.stdout), &reply); err != nil {
		t.Fatal(err)
	}
	if got.code != 0 || reply.Type != "list" || reply.Version != 1 || len(reply.Servers) != 2 {
		t.Fatalf("%+v reply=%+v", got, reply)
	}
	if reply.Servers[0]["port"] != float64(57301) || reply.Servers[1]["port"] != float64(57305) {
		t.Fatalf("servers out of port order: %v", reply.Servers)
	}
	for _, server := range reply.Servers {
		if _, ok := server["url"]; !ok {
			t.Fatalf("no url in %v", server)
		}
		if _, ok := server["token"]; ok {
			t.Fatalf("token listed in %v", server)
		}
	}
}

// @scenario specs/behaviours/command-line.feature: List leaves out a server that fails its authenticated probe
func TestGoaUnitListLeavesOutFailingServer(t *testing.T) {
	h := newTestHost(t)
	fakeHost(t, h)
	answering := goaRecord(t, h, 57300, 1, "")
	silent := goaRecord(t, h, 57301, 2, "")
	fleet := &goaFleet{answering: map[string]bool{answering.Instance: true}}
	goaUseFleet(h, []registryRecord{answering, silent}, fleet)
	state := goaUseState(t, h, answering, silent)
	got := goaCLI(h, []string{"list", "--state-dir", "/state"}, "")
	var reply struct {
		Servers []readyRecord `json:"servers"`
	}
	if err := json.Unmarshal([]byte(got.stdout), &reply); err != nil {
		t.Fatal(err)
	}
	if got.code != 0 || len(reply.Servers) != 1 || reply.Servers[0].Instance != answering.Instance {
		t.Fatalf("%+v servers=%v", got, reply.Servers)
	}
	if !slices.Contains(state.removed, "/state/"+silent.Instance+".json") {
		t.Fatalf("unverified record kept: removed=%v", state.removed)
	}
}

// @scenario specs/behaviours/command-line.feature: Stop refuses a malformed instance identity
func TestGoaUnitStopRefusesMalformedInstance(t *testing.T) {
	h := newTestHost(t)
	fakeHost(t, h)
	got := goaCLI(h, []string{"stop", "--state-dir", "/state", "--instance", "not-a-valid-identity"}, "")
	if got.stdout != "" || got.stderr != "media viewer: instance must be a valid server identity\n" || got.code != 1 {
		t.Fatalf("%+v", got)
	}
}

// @scenario specs/behaviours/command-line.feature: Stop refuses a server that fails its authenticated probe
func TestGoaUnitStopRefusesUnverifiedServer(t *testing.T) {
	h := newTestHost(t)
	fakeHost(t, h)
	silent := goaRecord(t, h, 57300, 1, "")
	fleet := &goaFleet{answering: map[string]bool{}}
	goaUseFleet(h, []registryRecord{silent}, fleet)
	goaUseState(t, h, silent)
	got := goaCLI(h, []string{"stop", "--state-dir", "/state", "--instance", silent.Instance}, "")
	if got.stdout != "" || !strings.Contains(got.stderr, "refusing to stop unverified server") || got.code != 1 {
		t.Fatalf("%+v", got)
	}
	if len(fleet.stopped) != 0 {
		t.Fatalf("close request sent to an unverified server: %v", fleet.stopped)
	}
}

// @scenario specs/behaviours/command-line.feature: Stop prints a stopped record for the instance
func TestGoaUnitStopPrintsStoppedRecord(t *testing.T) {
	h := newTestHost(t)
	fakeHost(t, h)
	running := goaRecord(t, h, 57300, 1, "")
	fleet := &goaFleet{answering: map[string]bool{running.Instance: true}}
	goaUseFleet(h, []registryRecord{running}, fleet)
	goaUseState(t, h, running)
	got := goaCLI(h, []string{"stop", "--state-dir", "/state", "--instance", running.Instance}, "")
	var reply struct {
		Type     string `json:"type"`
		Version  int    `json:"version"`
		Instance string `json:"instance"`
	}
	if err := json.Unmarshal([]byte(got.stdout), &reply); err != nil {
		t.Fatal(err)
	}
	if got.code != 0 || reply.Type != "stopped" || reply.Version != 1 || reply.Instance != running.Instance {
		t.Fatalf("%+v reply=%+v", got, reply)
	}
	if !slices.Equal(fleet.stopped, []string{running.Instance}) {
		t.Fatalf("close requests=%v", fleet.stopped)
	}
}

// @scenario specs/behaviours/command-line.feature: Serve refuses a relative root or an owner process below 1
func TestGoaUnitServeRefusesRelativeRootOrOwner(t *testing.T) {
	h := newTestHost(t)
	fakeHost(t, h)
	want := "media viewer: serve requires absolute root and a positive owner-pid\n"
	for _, args := range [][]string{
		{"serve", "--root", "relative/workspace", "--owner-pid", "4242", "--state-dir", "/var/tmp/state"},
		{"serve", "--root", "/var/tmp/workspace", "--owner-pid", "0", "--state-dir", "/var/tmp/state"},
	} {
		if got := goaCLI(h, args, ""); got.stderr != want || got.code != 1 || got.stdout != "" {
			t.Fatalf("%v: %+v", args, got)
		}
	}
}

// @scenario specs/behaviours/command-line.feature: Serve refuses a root that cannot be resolved or is not a directory
func TestGoaUnitServeRefusesUnusableRoot(t *testing.T) {
	h := newTestHost(t)
	t.Run("missing path", func(t *testing.T) {
		goaServeSetup(t, h, "")
		h.Eval = func(name string) (string, error) {
			return "", &fs.PathError{Op: "lstat", Path: name, Err: fs.ErrNotExist}
		}
		got := goaCLI(h, []string{"serve", "--state-dir", "/state", "--root", "/workspace/missing", "--owner-pid", "1"}, "")
		if got.code != 1 || !strings.Contains(got.stderr, "/workspace/missing") {
			t.Fatalf("%+v", got)
		}
	})
	t.Run("regular file", func(t *testing.T) {
		goaServeSetup(t, h, "")
		got := goaCLI(h, []string{"serve", "--state-dir", "/state", "--root", "/workspace/z.txt", "--owner-pid", "1"}, "")
		if got.code != 1 || got.stderr != "media viewer: workspace root is not a directory\n" {
			t.Fatalf("%+v", got)
		}
	})
}

// @scenario specs/behaviours/command-line.feature: Serve opens the initial file when it is a regular file in the root
func TestGoaUnitServeOpensInitialFile(t *testing.T) {
	h := newTestHost(t)
	setup := goaServeSetup(t, h, "notes/today.md")
	setup.files["notes/today.md"] = &fstest.MapFile{Data: []byte("# Today")}
	got := goaCLI(h, goaServeArgs("--initial-file", "/workspace/notes/today.md"), "stop\n")
	if got.code != 0 || got.stderr != "" {
		t.Fatalf("%+v", got)
	}
	parsed, err := url.Parse(goaReadyLine(t, got.stdout).URL)
	if err != nil {
		t.Fatal(err)
	}
	if parsed.Query().Get("file") != "notes/today.md" {
		t.Fatalf("url %s does not select notes/today.md", parsed)
	}
}

// @scenario specs/behaviours/command-line.feature: Serve selects README.md when the initial file is not usable
func TestGoaUnitServeFallsBackToReadme(t *testing.T) {
	h := newTestHost(t)
	for _, row := range []struct{ name, initial string }{
		{"no initial file", ""},
		{"a regular file outside the workspace", "/outside/notes.md"},
		{"a directory inside the workspace", "/workspace/docs"},
	} {
		t.Run(row.name, func(t *testing.T) {
			setup := goaServeSetup(t, h, "README.md")
			setup.files["outside/notes.md"] = &fstest.MapFile{Data: []byte("# Outside")}
			args := goaServeArgs()
			if row.initial != "" {
				args = goaServeArgs("--initial-file", row.initial)
			}
			got := goaCLI(h, args, "stop\n")
			if got.code != 0 || got.stderr != "" {
				t.Fatalf("%+v", got)
			}
			parsed, err := url.Parse(goaReadyLine(t, got.stdout).URL)
			if err != nil {
				t.Fatal(err)
			}
			if parsed.Query().Get("file") != "README.md" {
				t.Fatalf("url %s does not select README.md", parsed)
			}
		})
	}
}

// @scenario specs/behaviours/command-line.feature: Serve prints one ready record once its probe passes
func TestGoaUnitServePrintsOneReadyRecord(t *testing.T) {
	h := newTestHost(t)
	setup := goaServeSetup(t, h, "README.md")
	got := goaCLI(h, goaServeArgs(), "stop\n")
	if got.code != 0 || strings.Count(got.stdout, "\n") != 1 {
		t.Fatalf("%+v", got)
	}
	ready := goaReadyLine(t, got.stdout)
	if ready.Type != "ready" || ready.Version != 1 || ready.Root != "/workspace" || ready.Port != 57300 || ready.OwnerPID != 1 || ready.PID != 2 {
		t.Fatalf("ready=%+v", ready)
	}
	if !slices.Equal(setup.probes, []string{"http://127.0.0.1:57300/v/" + setup.expected.Token + "/api/info"}) {
		t.Fatalf("probes=%v", setup.probes)
	}
}

// @scenario specs/behaviours/server-lifecycle.feature: Serve stops when its owner process does not exist
func TestGoaUnitServeStopsWhenOwnerMissing(t *testing.T) {
	h := newTestHost(t)
	fakeHost(t, h)
	h.Kill = func(int, syscall.Signal) error { return syscall.ESRCH }
	got := goaCLI(h, goaServeArgs(), "")
	if got.stdout != "" || got.code != 1 || got.stderr != "media viewer: owner process is unavailable: no such process\n" {
		t.Fatalf("%+v", got)
	}
}

// @scenario specs/behaviours/server-lifecycle.feature: Serve does not publish a server that fails its startup check
func TestGoaUnitServeDoesNotPublishFailingStartup(t *testing.T) {
	h := newTestHost(t)
	setup := goaServeSetup(t, h, "")
	other := setup.expected.Ready
	other.Instance = "01234567-0123-4123-8123-0123456789ab"
	h.Request = func(*http.Request, time.Duration) (*http.Response, error) {
		data, err := json.Marshal(other)
		if err != nil {
			return nil, err
		}
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(bytes.NewReader(data))}, nil
	}
	published := 0
	h.Link = func(string, string) error {
		published++
		return nil
	}
	got := goaCLI(h, goaServeArgs(), "stop\n")
	if got.stdout != "" || got.code != 1 || published != 0 || got.stderr != "media viewer: server identity does not match registry\n" {
		t.Fatalf("%+v published=%d", got, published)
	}
}

// @scenario specs/behaviours/server-lifecycle.feature: A running server has a private registry record
func TestGoaUnitRegistryRecordPublishedPrivately(t *testing.T) {
	h := newTestHost(t)
	setup := goaServeSetup(t, h, "README.md")
	var modes, linked []string
	h.Mkdir = func(name string, perm fs.FileMode) error {
		modes = append(modes, fmt.Sprintf("mkdir %s %o", name, perm))
		return nil
	}
	h.Chmod = func(name string, perm fs.FileMode) error {
		modes = append(modes, fmt.Sprintf("chmod %s %o", name, perm))
		return nil
	}
	h.Link = func(_, to string) error {
		linked = append(linked, to)
		return nil
	}
	got := goaCLI(h, goaServeArgs(), "stop\n")
	want := "/state/" + setup.expected.Instance + ".json"
	if got.code != 0 || !slices.Equal(linked, []string{want}) || !slices.Equal(modes, []string{"mkdir /state 700", "chmod /state 700"}) {
		t.Fatalf("%+v linked=%v modes=%v", got, linked, modes)
	}
}

// @scenario specs/behaviours/server-lifecycle.feature: The registry record is removed when the server stops
func TestGoaUnitRegistryRecordRemovedOnStop(t *testing.T) {
	h := newTestHost(t)
	setup := goaServeSetup(t, h, "README.md")
	var removed []string
	h.Remove = func(name string) error {
		removed = append(removed, name)
		return nil
	}
	got := goaCLI(h, goaServeArgs(), "stop\n")
	if got.code != 0 || !slices.Contains(removed, "/state/"+setup.expected.Instance+".json") {
		t.Fatalf("%+v removed=%v", got, removed)
	}
}

// @scenario specs/behaviours/server-lifecycle.feature: Serve stops on a stop line, a closed pipe, SIGINT or SIGTERM
func TestGoaUnitServeStopsOnTrigger(t *testing.T) {
	h := newTestHost(t)
	for _, trigger := range []string{"stop line", "closed pipe", "interrupt signal", "terminate signal"} {
		t.Run(trigger, func(t *testing.T) {
			goaServeSetup(t, h, "")
			var server *memoryServer
			h.Server = func(http.Handler) serverLifecycle {
				server = &memoryServer{done: make(chan struct{})}
				return server
			}
			var signals []os.Signal
			cancels := make(chan context.CancelFunc, 1)
			h.Notify = func(parent context.Context, sigs ...os.Signal) (context.Context, context.CancelFunc) {
				signals = append(signals, sigs...)
				ctx, cancel := context.WithCancel(parent)
				cancels <- cancel
				return ctx, cancel
			}
			reader, writer := io.Pipe()
			defer func() {
				if err := writer.Close(); err != nil {
					t.Error(err)
				}
			}()
			done := make(chan error, 1)
			go func() {
				done <- h.serve(context.Background(), "/workspace", "/state", "", 1, reader, io.Discard)
			}()
			switch trigger {
			case "stop line":
				go func() {
					if _, err := io.WriteString(writer, "stop\n"); err != nil {
						t.Error(err)
					}
				}()
			case "closed pipe":
				if err := writer.Close(); err != nil {
					t.Fatal(err)
				}
			case "interrupt signal", "terminate signal":
				(<-cancels)()
			}
			if err := <-done; err != nil {
				t.Fatal(err)
			}
			select {
			case <-server.done:
			default:
				t.Fatal("server still running after the trigger")
			}
			if trigger == "interrupt signal" && !goaWatches(signals, os.Interrupt) {
				t.Fatalf("interrupt not watched: %v", signals)
			}
			if trigger == "terminate signal" && !goaWatches(signals, syscall.SIGTERM) {
				t.Fatalf("terminate not watched: %v", signals)
			}
		})
	}
}

// @scenario specs/behaviours/server-lifecycle.feature: Serve stops within 2 seconds after its owner process exits
func TestGoaUnitServeNoticesOwnerDeathWithinTwoSeconds(t *testing.T) {
	h := newTestHost(t)
	goaServeSetup(t, h, "")
	var interval time.Duration
	ticks := make(chan time.Time, 1)
	ticks <- time.Time{}
	h.Ticker = func(d time.Duration) *time.Ticker {
		interval = d
		return &time.Ticker{C: ticks}
	}
	var checks atomic.Int32
	h.Kill = func(int, syscall.Signal) error {
		if checks.Add(1) == 1 {
			return nil
		}
		return syscall.ESRCH
	}
	reader, writer := io.Pipe()
	defer func() {
		if err := writer.Close(); err != nil {
			t.Error(err)
		}
	}()
	if err := h.serve(context.Background(), "/workspace", "/state", "", 1, reader, io.Discard); err != nil {
		t.Fatal(err)
	}
	if interval <= 0 || interval > 2*time.Second {
		t.Fatalf("owner checked every %v", interval)
	}
}

// @scenario specs/behaviours/server-lifecycle.feature: Shutdown ends open live update streams
func TestGoaUnitShutdownEndsLiveStream(t *testing.T) {
	h := newTestHost(t)
	v := unitViewer(t, h)
	_, _, sub := fakeSubscription(t, h)
	released := false
	sub.Close = func() error {
		released = true
		return nil
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	r := unitRequest(v, http.MethodGet, "api/events?dirs=[]").WithContext(ctx)
	v.ServeHTTP(&streamResponse{}, r)
	if !released {
		t.Fatal("live update stream kept its watch after shutdown")
	}
}

// @scenario specs/behaviours/server-lifecycle.feature: A suspended owner keeps its server running
func TestGoaUnitSuspendedOwnerKeepsServer(t *testing.T) {
	h := newTestHost(t)
	goaServeSetup(t, h, "")
	calls := make(chan struct{}, 10)
	h.Kill = func(pid int, sig syscall.Signal) error {
		if pid != 1 || sig != 0 {
			t.Errorf("owner check pid=%d signal=%v", pid, sig)
		}
		calls <- struct{}{}
		return nil
	}
	ticks := make(chan time.Time, 2)
	ticks <- time.Time{}
	ticks <- time.Time{}
	h.Ticker = func(time.Duration) *time.Ticker { return &time.Ticker{C: ticks} }
	reader, writer := io.Pipe()
	done := make(chan error, 1)
	go func() { done <- h.serve(context.Background(), "/workspace", "/state", "", 1, reader, io.Discard) }()
	for range 3 {
		<-calls
	}
	select {
	case err := <-done:
		t.Fatalf("server stopped while its owner still existed: %v", err)
	default:
	}
	go func() {
		if _, err := io.WriteString(writer, "stop\n"); err != nil {
			t.Error(err)
		}
	}()
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
}

// @scenario specs/behaviours/server-lifecycle.feature: Each start gets a new instance identity and access token
func TestGoaUnitEachStartGetsNewIdentity(t *testing.T) {
	h := newTestHost(t)
	fakeHost(t, h)
	first := goaRecord(t, h, 57300, 1, "")
	second := goaRecord(t, h, 57300, 2, "")
	if first.Instance == second.Instance {
		t.Fatalf("instance reused: %s", first.Instance)
	}
	for _, record := range []registryRecord{first, second} {
		if len(record.Token) != 64 || !strings.Contains(record.URL, "/v/"+record.Token+"/") {
			t.Fatalf("token segment in %s", record.URL)
		}
	}
}

// @scenario specs/behaviours/server-lifecycle.feature: A request with headers over 16 KiB is refused
// @scenario specs/behaviours/server-lifecycle.feature: An idle connection is closed after 30 seconds
func TestGoaUnitHTTPServerLimitsHeadersAndIdleConnections(t *testing.T) {
	h := newTestHost(t)
	fakeHost(t, h)
	server, ok := h.Server(http.NotFoundHandler()).(*http.Server)
	if !ok || server.MaxHeaderBytes != 16*1024 || server.IdleTimeout != 30*time.Second {
		t.Fatalf("server limits: ok=%t headers=%d idle=%v", ok, server.MaxHeaderBytes, server.IdleTimeout)
	}
}

// @scenario specs/behaviours/server-lifecycle.feature: Serve fails when every port from 57300 to 57399 is busy
func TestGoaUnitServeFailsWhenEveryPortBusy(t *testing.T) {
	h := newTestHost(t)
	goaServeSetup(t, h, "")
	h.Listen = func(string, string) (net.Listener, error) { return nil, syscall.EADDRINUSE }
	got := goaCLI(h, goaServeArgs(), "")
	if got.stdout != "" || got.code != 1 || got.stderr != "media viewer: all media viewer ports 57300–57399 are occupied\n" {
		t.Fatalf("%+v", got)
	}
}

// @scenario specs/behaviours/server-lifecycle.feature: Closing the browser tab leaves the server running
func TestGoaUnitClosingTabLeavesServerRunning(t *testing.T) {
	h := newTestHost(t)
	v := unitViewer(t, h)
	stops := 0
	v.stop = func() { stops++ }
	scheduled := 0
	h.After = func(time.Duration, func()) *time.Timer {
		scheduled++
		return nil
	}
	fakeSubscription(t, h)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	r := unitRequest(v, http.MethodGet, "api/events?dirs=[]").WithContext(ctx)
	v.ServeHTTP(&streamResponse{}, r)
	if stops != 0 || scheduled != 0 {
		t.Fatalf("closing the stream stopped the server: stops=%d scheduled=%d", stops, scheduled)
	}
}

// @scenario specs/behaviours/server-lifecycle.feature: Listing another session's server does not change its owner
func TestGoaUnitListLeavesOwnerUnchanged(t *testing.T) {
	h := newTestHost(t)
	fakeHost(t, h)
	owned := goaRecord(t, h, 57301, 3, "")
	owned.OwnerPID = 4242
	fleet := &goaFleet{answering: map[string]bool{owned.Instance: true}}
	goaUseFleet(h, []registryRecord{owned}, fleet)
	state := goaUseState(t, h, owned)
	before := slices.Clone(state.files[owned.Instance+".json"].Data)
	got := goaCLI(h, []string{"list", "--state-dir", "/state"}, "")
	var reply struct {
		Servers []readyRecord `json:"servers"`
	}
	if err := json.Unmarshal([]byte(got.stdout), &reply); err != nil {
		t.Fatal(err)
	}
	if got.code != 0 || len(reply.Servers) != 1 || reply.Servers[0].OwnerPID != 4242 {
		t.Fatalf("%+v servers=%v", got, reply.Servers)
	}
	if !bytes.Equal(before, state.files[owned.Instance+".json"].Data) || len(state.removed) != 0 {
		t.Fatalf("list changed the record: removed=%v", state.removed)
	}
}

// @scenario specs/behaviours/workspace-access.feature: Requests with a foreign host header are refused
func TestGoaUnitForeignHostRefused(t *testing.T) {
	h := newTestHost(t)
	v, _ := goaViewer(t, h)
	for _, name := range []string{"localhost", "evil.example", "127.0.0.1:1"} {
		r := unitRequest(v, http.MethodGet, "api/info")
		r.Host = name
		w := httptest.NewRecorder()
		v.ServeHTTP(w, r)
		if w.Code != http.StatusForbidden || w.Body.String() != "invalid host\n" {
			t.Fatalf("%s: status=%d body=%q", name, w.Code, w.Body.String())
		}
	}
}

// @scenario specs/behaviours/workspace-access.feature: Requests from another origin are refused
func TestGoaUnitForeignOriginRefused(t *testing.T) {
	h := newTestHost(t)
	v, _ := goaViewer(t, h)
	for _, origin := range []string{"https://evil.example", "http://localhost", "null"} {
		r := unitRequest(v, http.MethodGet, "api/info")
		r.Header.Set("Origin", origin)
		w := httptest.NewRecorder()
		v.ServeHTTP(w, r)
		if w.Code != http.StatusForbidden || w.Body.String() != "invalid origin\n" {
			t.Fatalf("%s: status=%d body=%q", origin, w.Code, w.Body.String())
		}
	}
}

// @scenario specs/behaviours/workspace-access.feature: Requests outside the access token path are not found
func TestGoaUnitRequestsOutsideTokenNotFound(t *testing.T) {
	h := newTestHost(t)
	v, _ := goaViewer(t, h)
	for _, path := range []string{"/", "/api/info", "/v/not-the-token/api/info"} {
		w := httptest.NewRecorder()
		v.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "http://127.0.0.1:57300"+path, nil))
		if w.Code != http.StatusNotFound {
			t.Fatalf("%s: status=%d", path, w.Code)
		}
	}
}

// @scenario specs/behaviours/workspace-access.feature: Every response carries the safety headers
func TestGoaUnitEveryResponseCarriesSafetyHeaders(t *testing.T) {
	h := newTestHost(t)
	v, _ := goaViewer(t, h)
	outside := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:57300/api/info", nil)
	foreign := unitRequest(v, http.MethodGet, "api/info")
	foreign.Host = "evil.example"
	for _, r := range []*http.Request{unitRequest(v, http.MethodGet, ""), outside, foreign} {
		w := httptest.NewRecorder()
		v.ServeHTTP(w, r)
		h := w.Header()
		if h.Get("X-Content-Type-Options") != "nosniff" || h.Get("Cache-Control") != "no-store" || h.Get("Referrer-Policy") != "no-referrer" {
			t.Fatalf("%s: headers=%v", r.URL, h)
		}
	}
}

// @scenario specs/behaviours/workspace-access.feature: The viewer page allows scripts only from its own origin
func TestGoaUnitViewerPageScriptPolicy(t *testing.T) {
	h := newTestHost(t)
	v, _ := goaViewer(t, h)
	policy := goaGet(v, "").Header().Get("Content-Security-Policy")
	if got := goaDirective(policy, "script-src"); got != "'self'" {
		t.Fatalf("script-src=%q in %q", got, policy)
	}
}

// @scenario specs/behaviours/workspace-access.feature: Remote images may load from any host
func TestGoaUnitRemoteImagesAllowed(t *testing.T) {
	h := newTestHost(t)
	v, _ := goaViewer(t, h)
	sources := strings.Fields(goaDirective(goaGet(v, "").Header().Get("Content-Security-Policy"), "img-src"))
	if !slices.Contains(sources, "https:") || !slices.Contains(sources, "http:") {
		t.Fatalf("img-src=%v", sources)
	}
}

// @scenario specs/behaviours/workspace-access.feature: A raw HTML file is served as sandboxed plain text
func TestGoaUnitRawHTMLServedAsSandboxedText(t *testing.T) {
	h := newTestHost(t)
	v, files := goaViewer(t, h)
	files["page.html"] = &fstest.MapFile{Data: []byte("<script>bad()</script>")}
	w := goaGet(v, "api/raw?path=page.html")
	policy := w.Header().Get("Content-Security-Policy")
	if w.Code != http.StatusOK || w.Header().Get("Content-Type") != "text/plain; charset=utf-8" || !strings.HasPrefix(policy, "sandbox") {
		t.Fatalf("status=%d type=%q policy=%q", w.Code, w.Header().Get("Content-Type"), policy)
	}
}

// @scenario specs/behaviours/workspace-access.feature: Raw HTML in a Markdown document is shown as escaped text
func TestGoaUnitMarkdownScriptEscaped(t *testing.T) {
	h := newTestHost(t)
	v, files := goaViewer(t, h)
	files["doc.md"] = &fstest.MapFile{Data: []byte("# Doc\n\n<script>bad()</script>\n")}
	var result fileResult
	if err := json.Unmarshal(goaGet(v, "api/file?path=doc.md").Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(result.HTML, "&lt;script&gt;bad()&lt;/script&gt;") || strings.Contains(result.HTML, "<script") {
		t.Fatalf("html=%q", result.HTML)
	}
}

// @scenario specs/behaviours/workspace-access.feature: A caller holding the viewer URL can read workspace files
func TestGoaUnitViewerURLReadsFiles(t *testing.T) {
	h := newTestHost(t)
	v, files := goaViewer(t, h)
	files["notes.md"] = &fstest.MapFile{Data: []byte("# Notes\n\nsecret words")}
	w := goaGet(v, "api/file?path=notes.md")
	var result fileResult
	if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if w.Code != http.StatusOK || result.Path != "notes.md" || result.Name != "notes.md" || !strings.Contains(result.HTML, "secret words") {
		t.Fatalf("status=%d result=%+v", w.Code, result)
	}
}

// @scenario specs/behaviours/workspace-access.feature: Folders are listed before files in case-insensitive name order
func TestGoaUnitFoldersFirstCaseInsensitive(t *testing.T) {
	h := newTestHost(t)
	v, files := goaViewer(t, h)
	files["beta.md"] = &fstest.MapFile{Data: []byte("b")}
	files["Alpha.md"] = &fstest.MapFile{Data: []byte("a")}
	files["docs/a.md"] = &fstest.MapFile{Data: []byte("d")}
	files["Assets/logo.svg"] = &fstest.MapFile{Data: []byte("s")}
	var tree struct {
		Entries []treeEntry `json:"entries"`
	}
	if err := json.Unmarshal(goaGet(v, "api/tree?path=").Body.Bytes(), &tree); err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, entry := range tree.Entries {
		names = append(names, entry.Name)
	}
	if !slices.Equal(names, []string{"Assets", "docs", "Alpha.md", "beta.md"}) {
		t.Fatalf("order=%v", names)
	}
}

// @scenario specs/behaviours/workspace-access.feature: Excluded folder names are left out of the explorer listing
func TestGoaUnitExcludedFoldersLeftOutOfListing(t *testing.T) {
	h := newTestHost(t)
	for _, folder := range []string{".git", "node_modules", ".cache", "worktrees"} {
		t.Run(folder, func(t *testing.T) {
			v, files := goaViewer(t, h)
			files[folder+"/inside.md"] = &fstest.MapFile{Data: []byte("x")}
			files["visible.md"] = &fstest.MapFile{Data: []byte("v")}
			var tree struct {
				Entries []treeEntry `json:"entries"`
			}
			if err := json.Unmarshal(goaGet(v, "api/tree?path=").Body.Bytes(), &tree); err != nil {
				t.Fatal(err)
			}
			for _, entry := range tree.Entries {
				if entry.Name == folder {
					t.Fatalf("listing includes %s", folder)
				}
			}
		})
	}
}

// @scenario specs/behaviours/workspace-access.feature: Excluded folder names are left out of search results
func TestGoaUnitExcludedFoldersLeftOutOfSearch(t *testing.T) {
	h := newTestHost(t)
	for _, folder := range []string{".git", "node_modules", ".cache", "worktrees"} {
		t.Run(folder, func(t *testing.T) {
			v, files := goaViewer(t, h)
			files[folder+"/target.md"] = &fstest.MapFile{Data: []byte("x")}
			var result struct {
				Entries []searchEntry `json:"entries"`
			}
			if err := json.Unmarshal(goaGet(v, "api/search?q=target").Body.Bytes(), &result); err != nil {
				t.Fatal(err)
			}
			for _, entry := range result.Entries {
				if entry.Path == folder+"/target.md" {
					t.Fatalf("search includes %s", entry.Path)
				}
			}
		})
	}
}

// @scenario specs/behaviours/workspace-access.feature: Other hidden folders appear in the explorer listing
func TestGoaUnitOtherHiddenFoldersListed(t *testing.T) {
	h := newTestHost(t)
	v, files := goaViewer(t, h)
	files[".notes/inside.md"] = &fstest.MapFile{Data: []byte("x")}
	var tree struct {
		Entries []treeEntry `json:"entries"`
	}
	if err := json.Unmarshal(goaGet(v, "api/tree?path=").Body.Bytes(), &tree); err != nil {
		t.Fatal(err)
	}
	if len(tree.Entries) != 1 || tree.Entries[0].Name != ".notes" || tree.Entries[0].Kind != "directory" {
		t.Fatalf("entries=%v", tree.Entries)
	}
}

// @scenario specs/behaviours/workspace-access.feature: A file in an excluded folder is still readable by its path
func TestGoaUnitExcludedFolderFileReadable(t *testing.T) {
	h := newTestHost(t)
	v, files := goaViewer(t, h)
	files["node_modules/pkg/readme.md"] = &fstest.MapFile{Data: []byte("# Readme\n")}
	w := goaGet(v, "api/file?path=node_modules/pkg/readme.md")
	var result fileResult
	if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if w.Code != http.StatusOK || result.Name != "readme.md" || !strings.Contains(result.HTML, "Readme") {
		t.Fatalf("status=%d result=%+v", w.Code, result)
	}
}

// @scenario specs/behaviours/workspace-access.feature: A path that leaves the workspace is refused
func TestGoaUnitEscapingPathsRefused(t *testing.T) {
	h := newTestHost(t)
	v, files := goaViewer(t, h)
	files["notes.md"] = &fstest.MapFile{Data: []byte("# Notes")}
	for _, value := range []string{"../outside.md", "/etc/hosts", "notes.md%00"} {
		w := httptest.NewRecorder()
		v.ServeHTTP(w, unitRequest(v, http.MethodGet, "api/file?path="+value))
		if w.Code != http.StatusNotFound || w.Body.String() != "file is unavailable\n" {
			t.Fatalf("%q: status=%d body=%q", value, w.Code, w.Body.String())
		}
	}
}

// @scenario specs/behaviours/workspace-access.feature: A symbolic link that points outside the workspace is refused
func TestGoaUnitOutsideSymlinkRefused(t *testing.T) {
	h := newTestHost(t)
	v, files := goaViewer(t, h)
	files["alias.md"] = &fstest.MapFile{Data: []byte("# Alias")}
	files["outside/secret.md"] = &fstest.MapFile{Data: []byte("# Secret")}
	resolve := h.Eval
	h.Eval = func(name string) (string, error) {
		if strings.HasSuffix(name, "alias.md") {
			return "/outside/secret.md", nil
		}
		return resolve(name)
	}
	w := goaGet(v, "api/file?path=alias.md")
	if w.Code != http.StatusNotFound || w.Body.String() != "file is unavailable\n" {
		t.Fatalf("status=%d body=%q", w.Code, w.Body.String())
	}
}

// @scenario specs/behaviours/workspace-access.feature: A special file in the workspace cannot be viewed
func TestGoaUnitSpecialFilesRefused(t *testing.T) {
	h := newTestHost(t)
	for _, mode := range []fs.FileMode{fs.ModeNamedPipe, fs.ModeSocket} {
		v, files := goaViewer(t, h)
		files["special-entry"] = &fstest.MapFile{Mode: mode}
		w := goaGet(v, "api/file?path=special-entry")
		if w.Code != http.StatusNotFound || w.Body.String() != "file is unavailable\n" {
			t.Fatalf("%v: status=%d body=%q", mode, w.Code, w.Body.String())
		}
	}
}

// @scenario specs/behaviours/workspace-access.feature: A file that cannot be shown inline is offered as a download
func TestGoaUnitNonInlineFilesOfferedAsDownload(t *testing.T) {
	h := newTestHost(t)
	for _, content := range []string{
		string(bytes.Repeat([]byte("a"), previewLimit+1)),
		"binary\x00data",
		"not utf-8 \xff\xfe",
	} {
		v, files := goaViewer(t, h)
		files["sample.dat"] = &fstest.MapFile{Data: []byte(content)}
		w := goaGet(v, "api/file?path=sample.dat")
		var result map[string]any
		if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
			t.Fatal(err)
		}
		_, hasHTML := result["html"]
		_, hasText := result["text"]
		if w.Code != http.StatusOK || result["kind"] != "download" || hasHTML || hasText {
			t.Fatalf("status=%d result=%v", w.Code, result)
		}
	}
}

// @scenario specs/behaviours/command-line.feature: Serve opens the initial file when it is a regular file in the root
func TestGoaUnitServeResolvesSymlinkedRootForInitialFile(t *testing.T) {
	h := newTestHost(t)
	setup := goaServeSetup(t, h, "notes/today.md")
	setup.files["notes/today.md"] = &fstest.MapFile{Data: []byte("# Today")}
	resolve := h.Eval
	h.Eval = func(name string) (string, error) {
		if name == "/alias" || strings.HasPrefix(name, "/alias/") {
			name = "/workspace" + strings.TrimPrefix(name, "/alias")
		}
		return resolve(name)
	}
	got := goaCLI(h, []string{"serve", "--state-dir", "/state", "--root", "/alias", "--owner-pid", "1", "--initial-file", "/alias/notes/today.md"}, "stop\n")
	if got.code != 0 || got.stderr != "" {
		t.Fatalf("%+v", got)
	}
	parsed, err := url.Parse(goaReadyLine(t, got.stdout).URL)
	if err != nil {
		t.Fatal(err)
	}
	if parsed.Query().Get("file") != "notes/today.md" {
		t.Fatalf("url %s does not select notes/today.md", parsed)
	}
}
