//go:build integration

package wiring_test

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
)

// goaCommandResult is what one run of the viewer command in a child process printed and exited with.
type goaCommandResult struct {
	stdout, stderr string
	code           int
}

// TestGoaCommandHelper runs the command line in a child process, as the installed binary runs.
func TestGoaCommandHelper(t *testing.T) {
	host := newTestHost(t)
	if os.Getenv("MEDIA_VIEWER_GOA_HELPER") != "1" {
		return
	}
	for i, arg := range os.Args {
		if arg == "--" {
			host.Args = os.Args[i+1:]
			host.exit = os.Exit
			host.main()
			os.Exit(0)
		}
	}
	t.Fatal("helper command missing")
}

// goaCommand runs the viewer command in a child process and returns what it printed and exited with.
func goaCommand(t *testing.T, args ...string) goaCommandResult {
	t.Helper()
	command := exec.CommandContext(context.Background(), os.Args[0], append([]string{"-test.run=^TestGoaCommandHelper$", "--"}, args...)...) //nolint:gosec // G204: the test re-runs its own binary
	command.Env = append(os.Environ(), "MEDIA_VIEWER_GOA_HELPER=1")
	command.Stdin = strings.NewReader("")
	var stdout, stderr bytes.Buffer
	command.Stdout = &stdout
	command.Stderr = &stderr
	code := 0
	if err := command.Run(); err != nil {
		var exit *exec.ExitError
		if !errors.As(err, &exit) {
			t.Fatal(err)
		}
		code = exit.ExitCode()
	}
	return goaCommandResult{stdout.String(), stderr.String(), code}
}

// goaStop asks a started server to stop through its owner pipe and waits for the process to end.
func goaStop(t *testing.T, process *processFixture) {
	t.Helper()
	if _, err := io.WriteString(process.input, "stop\n"); err != nil {
		t.Fatal(err)
	}
	stoppedProcess(t, process)
}

// unixSocketPathLimit is the longest path bind accepts for a unix socket:
// sun_path holds 104 bytes on macOS and 108 on Linux, NUL included.
const unixSocketPathLimit = 103

// shortSocketDir returns an empty directory, removed with t, in which a unix
// socket named name stays within the sun_path limit. t.TempDir embeds the test
// name under $TMPDIR, and a long macOS temp root can push the socket path past
// the limit, so the directory moves to /tmp when the default one is too long.
func shortSocketDir(t *testing.T, name string) string {
	t.Helper()
	dir := t.TempDir()
	resolved, err := filepath.EvalSymlinks(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(filepath.Join(resolved, name)) <= unixSocketPathLimit {
		return dir
	}
	// t.TempDir cannot help here: its path under $TMPDIR is the one that is too long.
	dir, err = os.MkdirTemp("/tmp", "mg-") //nolint:usetesting // a socket path under $TMPDIR exceeds sun_path
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := os.RemoveAll(dir); err != nil {
			t.Error(err)
		}
	})
	return dir
}

// goaCanonical returns a fresh workspace directory with its symbolic links resolved.
func goaCanonical(t *testing.T) string {
	t.Helper()
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return root
}

// goaHold binds loopback ports for the test, so the run under test finds them busy.
func goaHold(t *testing.T, ports ...int) map[int]net.Listener {
	t.Helper()
	held := map[int]net.Listener{}
	t.Cleanup(func() {
		for port, listener := range held {
			if err := listener.Close(); err != nil {
				t.Error(port, err)
			}
		}
	})
	for _, port := range ports {
		listener, err := listen(t, "tcp4", fmt.Sprintf("127.0.0.1:%d", port))
		if err != nil {
			t.Fatalf("port %d is not free for this scenario: %v", port, err)
		}
		held[port] = listener
	}
	return held
}

// goaRelease frees one port that goaHold bound.
func goaRelease(t *testing.T, held map[int]net.Listener, port int) {
	t.Helper()
	if err := held[port].Close(); err != nil {
		t.Fatal(err)
	}
	delete(held, port)
}

// goaHoldRange binds every free port of the viewer's range and leaves the busy ones to their owners.
func goaHoldRange(t *testing.T) {
	t.Helper()
	var listeners []net.Listener
	t.Cleanup(func() {
		for _, listener := range listeners {
			if err := listener.Close(); err != nil {
				t.Error(err)
			}
		}
	})
	for port := 57300; port <= 57399; port++ {
		listener, err := listen(t, "tcp4", fmt.Sprintf("127.0.0.1:%d", port))
		if err == nil {
			listeners = append(listeners, listener)
		} else if !isPortOccupied(err) {
			t.Fatal(err)
		}
	}
}

// goaFreePort returns a port of the viewer's range that nothing listens on at the moment.
func goaFreePort(t *testing.T) int {
	t.Helper()
	for port := 57300; port <= 57399; port++ {
		listener, err := listen(t, "tcp4", fmt.Sprintf("127.0.0.1:%d", port))
		if err != nil {
			continue
		}
		if err := listener.Close(); err != nil {
			t.Fatal(err)
		}
		return port
	}
	t.Fatal("no free port in the viewer range")
	return 0
}

// goaStaleRecord writes a registry record whose server is gone, so its probe fails.
func goaStaleRecord(t *testing.T, host *testHost, state string) registryRecord {
	t.Helper()
	record, err := host.newRecord(t.TempDir(), goaFreePort(t), os.Getpid(), "")
	if err != nil {
		t.Fatal(err)
	}
	if err := host.writeRecord(state, record); err != nil {
		t.Fatal(err)
	}
	return record
}

// goaFetch sends one request and returns the response with its body read.
func goaFetch(t *testing.T, request *http.Request) (fetched, []byte) {
	t.Helper()
	response, err := http.DefaultClient.Do(request)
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
	return fetched{StatusCode: response.StatusCode, Header: response.Header}, data
}

// goaOrigin returns the scheme and host of a viewer address, without its access token.
func goaOrigin(t *testing.T, address string) string {
	t.Helper()
	parsed, err := url.Parse(address)
	if err != nil {
		t.Fatal(err)
	}
	return parsed.Scheme + "://" + parsed.Host
}

// goaTree lists the workspace root through the viewer's explorer route.
func goaTree(t *testing.T, address string) []treeEntry {
	t.Helper()
	_, data := goaFetch(t, mustRequest(t, address+"api/tree?path="))
	var tree struct {
		Entries []treeEntry `json:"entries"`
	}
	if err := json.Unmarshal(data, &tree); err != nil {
		t.Fatal(err)
	}
	return tree.Entries
}

// mustRequest builds a GET request for the address, failing the test on a malformed address.
func mustRequest(t *testing.T, address string) *http.Request {
	t.Helper()
	request, err := http.NewRequestWithContext(t.Context(), http.MethodGet, address, nil)
	if err != nil {
		t.Fatal(err)
	}
	return request
}

// @scenario specs/behaviours/command-line.feature: Version prints the version and protocol as JSON
func TestGoaIntegrationVersionJSON(t *testing.T) {
	got := goaCommand(t, "version", "--json")
	var reply map[string]any
	if err := json.Unmarshal([]byte(got.stdout), &reply); err != nil {
		t.Fatal(err)
	}
	if got.code != 0 || got.stderr != "" || len(reply) != 2 || reply["version"] != "v0.6.0" || reply["protocol"] != float64(1) {
		t.Fatalf("%+v reply=%v", got, reply)
	}
}

// @scenario specs/behaviours/command-line.feature: Version is refused without the json flag
func TestGoaIntegrationVersionNeedsJSONFlag(t *testing.T) {
	for _, args := range [][]string{{"version"}, {"version", "--json", "extra"}} {
		got := goaCommand(t, args...)
		if got.stdout != "" || got.stderr != "media viewer: version requires --json\n" || got.code != 1 {
			t.Fatalf("%v: %+v", args, got)
		}
	}
}

// @scenario specs/behaviours/command-line.feature: No arguments prints the usage message
func TestGoaIntegrationNoArgumentsPrintsUsage(t *testing.T) {
	got := goaCommand(t)
	if got.stdout != "" || got.stderr != "media viewer: usage: media-glance serve|list|stop|version\n" || got.code != 1 {
		t.Fatalf("%+v", got)
	}
}

// @scenario specs/behaviours/command-line.feature: An unknown subcommand is refused and named
func TestGoaIntegrationUnknownSubcommandIsNamed(t *testing.T) {
	got := goaCommand(t, "frobnicate", "--state-dir", goaCanonical(t))
	if got.stdout != "" || got.stderr != "media viewer: unknown command \"frobnicate\"\n" || got.code != 1 {
		t.Fatalf("%+v", got)
	}
}

// @scenario specs/behaviours/command-line.feature: Commands other than version need an absolute state directory
func TestGoaIntegrationStateDirectoryMustBeAbsolute(t *testing.T) {
	want := "media viewer: state-dir must be absolute; unexpected positional arguments are forbidden\n"
	for _, args := range [][]string{
		{"list", "--state-dir", "relative/state"},
		{"serve", "--state-dir", "relative/state"},
		{"list", "--state-dir", "/var/tmp/state", "extra"},
	} {
		if got := goaCommand(t, args...); got.stderr != want || got.code != 1 || got.stdout != "" {
			t.Fatalf("%v: %+v", args, got)
		}
	}
}

// @scenario specs/behaviours/command-line.feature: A failed command reports its error on stderr and exits with status 1
func TestGoaIntegrationFailedCommandExitsOne(t *testing.T) {
	for _, row := range []struct {
		args    []string
		message string
	}{
		{[]string{"version"}, "version requires --json"},
		{[]string{"stop", "--state-dir", "/var/tmp/state", "--instance", "not-an-id"}, "instance must be a valid server identity"},
	} {
		got := goaCommand(t, row.args...)
		if got.stdout != "" || got.stderr != "media viewer: "+row.message+"\n" || got.code != 1 {
			t.Fatalf("%v: %+v", row.args, got)
		}
	}
}

// @scenario specs/behaviours/command-line.feature: List prints the verified servers as JSON sorted by port
func TestGoaIntegrationListSortedByPort(t *testing.T) {
	held := goaHold(t, 57300, 57301, 57302, 57303, 57304)
	state := t.TempDir()
	first := startProcess(t, goaCanonical(t), state, os.Getpid())
	if first.ready.Port != 57305 {
		t.Fatalf("first server on port %d, want 57305", first.ready.Port)
	}
	goaRelease(t, held, 57301)
	second := startProcess(t, goaCanonical(t), state, os.Getpid())
	if second.ready.Port != 57301 {
		t.Fatalf("second server on port %d, want 57301", second.ready.Port)
	}
	got := goaCommand(t, "list", "--state-dir", state)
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
	goaCheckListedFields(t, reply.Servers)
	goaStop(t, first)
	goaStop(t, second)
}

// @scenario specs/behaviours/command-line.feature: List leaves out a server that fails its authenticated probe
func TestGoaIntegrationListLeavesOutFailingServer(t *testing.T) {
	host := newTestHost(t)
	state := t.TempDir()
	live := startProcess(t, goaCanonical(t), state, os.Getpid())
	dead := goaStaleRecord(t, host, state)
	got := goaCommand(t, "list", "--state-dir", state)
	var reply struct {
		Servers []readyRecord `json:"servers"`
	}
	if err := json.Unmarshal([]byte(got.stdout), &reply); err != nil {
		t.Fatal(err)
	}
	if got.code != 0 || len(reply.Servers) != 1 || reply.Servers[0].Instance != live.ready.Instance || reply.Servers[0].Instance == dead.Instance {
		t.Fatalf("%+v servers=%v", got, reply.Servers)
	}
	goaStop(t, live)
}

// @scenario specs/behaviours/command-line.feature: Stop refuses a malformed instance identity
func TestGoaIntegrationStopRefusesMalformedIdentity(t *testing.T) {
	got := goaCommand(t, "stop", "--state-dir", goaCanonical(t), "--instance", "not-a-valid-identity")
	if got.stdout != "" || got.stderr != "media viewer: instance must be a valid server identity\n" || got.code != 1 {
		t.Fatalf("%+v", got)
	}
}

// @scenario specs/behaviours/command-line.feature: Stop refuses a server that fails its authenticated probe
func TestGoaIntegrationStopRefusesUnverifiedServer(t *testing.T) {
	host := newTestHost(t)
	state := t.TempDir()
	dead := goaStaleRecord(t, host, state)
	got := goaCommand(t, "stop", "--state-dir", state, "--instance", dead.Instance)
	if got.stdout != "" || !strings.Contains(got.stderr, "refusing to stop unverified server") || got.code != 1 {
		t.Fatalf("%+v", got)
	}
}

// @scenario specs/behaviours/command-line.feature: Stop prints a stopped record for the instance
func TestGoaIntegrationStopPrintsStoppedRecord(t *testing.T) {
	state := t.TempDir()
	process := startProcess(t, goaCanonical(t), state, os.Getpid())
	got := goaCommand(t, "stop", "--state-dir", state, "--instance", process.ready.Instance)
	var reply struct {
		Type     string `json:"type"`
		Version  int    `json:"version"`
		Instance string `json:"instance"`
	}
	if err := json.Unmarshal([]byte(got.stdout), &reply); err != nil {
		t.Fatal(err)
	}
	if got.code != 0 || got.stderr != "" || reply.Type != "stopped" || reply.Version != 1 || reply.Instance != process.ready.Instance {
		t.Fatalf("%+v reply=%+v", got, reply)
	}
	stoppedProcess(t, process)
	if response, err := get(t, http.DefaultClient, process.ready.URL+"api/info"); err == nil {
		if closeErr := response.Body.Close(); closeErr != nil {
			t.Error(closeErr)
		}
		t.Fatal("server still answers after stop")
	}
}

// @scenario specs/behaviours/command-line.feature: Serve refuses a relative root or an owner process below 1
func TestGoaIntegrationServeRefusesRelativeRootOrOwner(t *testing.T) {
	want := "media viewer: serve requires absolute root and a positive owner-pid\n"
	for _, args := range [][]string{
		{"serve", "--root", "relative/workspace", "--owner-pid", "4242", "--state-dir", "/var/tmp/state"},
		{"serve", "--root", "/var/tmp/workspace", "--owner-pid", "0", "--state-dir", "/var/tmp/state"},
	} {
		if got := goaCommand(t, args...); got.stderr != want || got.code != 1 || got.stdout != "" {
			t.Fatalf("%v: %+v", args, got)
		}
	}
}

// @scenario specs/behaviours/command-line.feature: Serve refuses a root that cannot be resolved or is not a directory
func TestGoaIntegrationServeRefusesUnusableRoot(t *testing.T) {
	state := t.TempDir()
	parent := t.TempDir()
	missing := filepath.Join(parent, "missing")
	// The server reports the root it resolved, so a symlinked TMPDIR (macOS /var/folders -> /private/var) names the real parent.
	resolvedParent, err := filepath.EvalSymlinks(parent)
	if err != nil {
		t.Fatal(err)
	}
	resolvedMissing := filepath.Join(resolvedParent, "missing")
	got := goaCommand(t, "serve", "--root", missing, "--owner-pid", strconv.Itoa(os.Getpid()), "--state-dir", state)
	if got.stdout != "" || got.code != 1 || !strings.Contains(got.stderr, resolvedMissing) {
		t.Fatalf("missing root: %+v", got)
	}
	file := filepath.Join(t.TempDir(), "z.txt")
	if err := os.WriteFile(file, []byte("text"), 0o600); err != nil {
		t.Fatal(err)
	}
	got = goaCommand(t, "serve", "--root", file, "--owner-pid", strconv.Itoa(os.Getpid()), "--state-dir", state)
	if got.stdout != "" || got.code != 1 || got.stderr != "media viewer: workspace root is not a directory\n" {
		t.Fatalf("regular file root: %+v", got)
	}
}

// @scenario specs/behaviours/command-line.feature: Serve selects README.md when the initial file is not usable
func TestGoaIntegrationServeFallsBackToReadme(t *testing.T) {
	for _, row := range []string{"no initial file", "a regular file outside the workspace", "a directory inside the workspace"} {
		t.Run(row, func(t *testing.T) {
			root := goaCanonical(t)
			if err := os.WriteFile(filepath.Join(root, "README.md"), []byte("# Readme"), 0o600); err != nil {
				t.Fatal(err)
			}
			initial := ""
			switch row {
			case "a regular file outside the workspace":
				initial = filepath.Join(goaCanonical(t), "notes.md")
				if err := os.WriteFile(initial, []byte("# Outside"), 0o600); err != nil {
					t.Fatal(err)
				}
			case "a directory inside the workspace":
				initial = filepath.Join(root, "docs")
				if err := os.Mkdir(initial, 0o700); err != nil {
					t.Fatal(err)
				}
			}
			process := startProcessWithInitial(t, root, t.TempDir(), os.Getpid(), initial)
			parsed, err := url.Parse(process.ready.URL)
			if err != nil {
				t.Fatal(err)
			}
			if parsed.Query().Get("file") != "README.md" {
				t.Fatalf("readiness url selects %q", parsed.Query().Get("file"))
			}
			goaStop(t, process)
		})
	}
}

// @scenario specs/behaviours/command-line.feature: Serve prints one ready record once its probe passes
func TestGoaIntegrationServePrintsOneReadyRecord(t *testing.T) {
	root := goaCanonical(t)
	state := t.TempDir()
	command, input, reader := goaStartServe(t, root, state)
	ready := goaReadReadyLine(t, reader)
	if ready.Type != "ready" || ready.Version != 1 || ready.Root != root || ready.OwnerPID != os.Getpid() || ready.PID != command.Process.Pid {
		t.Fatalf("ready=%+v", ready)
	}
	if status, _ := request(t, ready.URL); status != http.StatusOK {
		t.Fatalf("server did not answer at its url: %d", status)
	}
	if closeErr := input.Close(); closeErr != nil {
		t.Fatal(closeErr)
	}
	goaCheckNoMoreOutput(t, reader)
	if err := command.Wait(); err != nil {
		t.Fatal(err)
	}
}

// goaStartServe starts the serve command helper and returns it, its owner input, and a reader over its output.
func goaStartServe(t *testing.T, root, state string) (*exec.Cmd, io.WriteCloser, *bufio.Reader) {
	t.Helper()
	command := exec.CommandContext(context.Background(), os.Args[0], "-test.run=^TestGoaCommandHelper$", "--", "serve", "--root", root, "--state-dir", state, "--owner-pid", strconv.Itoa(os.Getpid())) //nolint:gosec // G204: the test re-runs its own binary
	command.Env = append(os.Environ(), "MEDIA_VIEWER_GOA_HELPER=1")
	input, err := command.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	output, err := command.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if startErr := command.Start(); startErr != nil {
		t.Fatal(startErr)
	}
	return command, input, bufio.NewReader(output)
}

// goaReadReadyLine reads the first output line and decodes it as a readiness record.
func goaReadReadyLine(t *testing.T, reader *bufio.Reader) readyRecord {
	t.Helper()
	line, err := reader.ReadString('\n')
	if err != nil {
		t.Fatal(err)
	}
	var ready readyRecord
	if unmarshalErr := json.Unmarshal([]byte(line), &ready); unmarshalErr != nil {
		t.Fatalf("first line %q: %v", line, unmarshalErr)
	}
	return ready
}

// goaCheckNoMoreOutput checks that nothing follows the readiness record.
func goaCheckNoMoreOutput(t *testing.T, reader *bufio.Reader) {
	t.Helper()
	rest, err := io.ReadAll(reader)
	if err != nil {
		t.Fatal(err)
	}
	if len(rest) != 0 {
		t.Fatalf("more output after the ready record: %q", rest)
	}
}

// @scenario specs/behaviours/server-lifecycle.feature: Serve binds the loopback address on the first free port
func TestGoaIntegrationServeBindsFirstFreePort(t *testing.T) {
	goaHold(t, 57300)
	process := startProcess(t, goaCanonical(t), t.TempDir(), os.Getpid())
	if process.ready.Port != 57301 || !strings.HasPrefix(process.ready.URL, "http://127.0.0.1:57301/") {
		t.Fatalf("ready=%+v", process.ready)
	}
	goaStop(t, process)
}

// @scenario specs/behaviours/server-lifecycle.feature: Serve does not publish a server that fails its startup check
// goaMismatchIdentity rewrites a probed identity so that it names another instance.
func goaMismatchIdentity(response *http.Response) (*http.Response, error) {
	var record readyRecord
	if decodeErr := json.NewDecoder(response.Body).Decode(&record); decodeErr != nil {
		return nil, decodeErr
	}
	if closeErr := response.Body.Close(); closeErr != nil {
		return nil, closeErr
	}
	record.Instance = "01234567-0123-4123-8123-0123456789ab"
	data, err := json.Marshal(record)
	if err != nil {
		return nil, err
	}
	response.Body = io.NopCloser(bytes.NewReader(data))
	return response, nil
}

func TestGoaIntegrationServeRefusesUnmatchedStartup(t *testing.T) {
	host := newTestHost(t)
	saved := host.Host
	t.Cleanup(func() { host.Host = saved })
	root := goaCanonical(t)
	state := t.TempDir()
	probe := host.Request
	host.Request = func(request *http.Request, timeout time.Duration) (*http.Response, error) {
		response, err := probe(request, timeout)
		if err != nil {
			return nil, err
		}
		return goaMismatchIdentity(response)
	}
	input, writer := io.Pipe()
	defer func() {
		if err := writer.Close(); err != nil {
			t.Error(err)
		}
	}()
	var stdout bytes.Buffer
	err := host.serve(context.Background(), root, state, os.Getpid(), input, &stdout)
	if err == nil || !strings.Contains(err.Error(), "does not match") || stdout.Len() != 0 {
		t.Fatalf("serve err=%v stdout=%q", err, stdout.String())
	}
	entries, err := os.ReadDir(state)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 0 {
		t.Fatalf("registry left %d entries", len(entries))
	}
}

// @scenario specs/behaviours/server-lifecycle.feature: Serve stops when its owner process does not exist
func TestGoaIntegrationServeStopsWhenOwnerMissing(t *testing.T) {
	gone := exec.CommandContext(context.Background(), os.Args[0], "-test.run=^$") //nolint:gosec // G204: the test re-runs its own binary
	if err := gone.Run(); err != nil {
		t.Fatal(err)
	}
	got := goaCommand(t, "serve", "--root", goaCanonical(t), "--state-dir", t.TempDir(), "--owner-pid", strconv.Itoa(gone.Process.Pid))
	if got.stdout != "" || got.code != 1 || !strings.Contains(got.stderr, "owner process is unavailable") {
		t.Fatalf("%+v", got)
	}
}

// @scenario specs/behaviours/server-lifecycle.feature: A running server has a private registry record
func TestGoaIntegrationRegistryRecordPrivate(t *testing.T) {
	state := t.TempDir()
	process := startProcess(t, goaCanonical(t), state, os.Getpid())
	info, err := os.Stat(filepath.Join(state, process.ready.Instance+".json"))
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("registry mode %v", info.Mode())
	}
	goaStop(t, process)
}

// @scenario specs/behaviours/server-lifecycle.feature: Serve stops on a stop line, a closed pipe, SIGINT or SIGTERM
func TestGoaIntegrationServeStopsOnTrigger(t *testing.T) {
	for _, row := range []struct {
		name string
		fire func(t *testing.T, process *processFixture)
	}{
		{"the owner sends the stop line", func(t *testing.T, process *processFixture) {
			t.Helper()
			if _, err := io.WriteString(process.input, "stop\n"); err != nil {
				t.Fatal(err)
			}
		}},
		{"the owner closes the ownership pipe", func(t *testing.T, process *processFixture) {
			t.Helper()
			if err := process.input.Close(); err != nil {
				t.Fatal(err)
			}
		}},
		{"the process receives an interrupt signal", func(t *testing.T, process *processFixture) {
			t.Helper()
			if err := process.cmd.Process.Signal(os.Interrupt); err != nil {
				t.Fatal(err)
			}
		}},
		{"the process receives a terminate signal", func(t *testing.T, process *processFixture) {
			t.Helper()
			if err := process.cmd.Process.Signal(syscall.SIGTERM); err != nil {
				t.Fatal(err)
			}
		}},
	} {
		t.Run(row.name, func(t *testing.T) {
			process := startProcess(t, goaCanonical(t), t.TempDir(), os.Getpid())
			row.fire(t, process)
			stoppedProcess(t, process)
			if response, err := get(t, http.DefaultClient, process.ready.URL+"api/info"); err == nil {
				if closeErr := response.Body.Close(); closeErr != nil {
					t.Error(closeErr)
				}
				t.Fatal("server still answers after it stopped")
			}
		})
	}
}

// @scenario specs/behaviours/server-lifecycle.feature: Serve stops within 2 seconds after its owner process exits
func TestGoaIntegrationServeStopsAfterOwnerExits(t *testing.T) {
	owner := exec.CommandContext(context.Background(), "sleep", "60")
	if err := owner.Start(); err != nil {
		t.Fatal(err)
	}
	process := startProcess(t, goaCanonical(t), t.TempDir(), owner.Process.Pid)
	if err := owner.Process.Kill(); err != nil {
		t.Fatal(err)
	}
	if err := owner.Wait(); err == nil {
		t.Fatal("killed owner exited successfully")
	}
	started := time.Now()
	for {
		response, err := get(t, http.DefaultClient, process.ready.URL+"api/info")
		if err != nil {
			break
		}
		if err := response.Body.Close(); err != nil {
			t.Fatal(err)
		}
		if time.Since(started) > 2*time.Second {
			t.Fatal("server still answers 2 seconds after its owner exited")
		}
		time.Sleep(100 * time.Millisecond)
	}
	stoppedProcess(t, process)
}

// @scenario specs/behaviours/server-lifecycle.feature: Shutdown ends open live update streams
func TestGoaIntegrationShutdownEndsLiveStream(t *testing.T) {
	process := startProcess(t, goaCanonical(t), t.TempDir(), os.Getpid())
	stream, err := get(t, http.DefaultClient, process.ready.URL+"api/events?dirs=%5B%5D")
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if err := stream.Body.Close(); err != nil {
			t.Fatal(err)
		}
	}()
	ended := make(chan error, 1)
	go func() {
		_, copyErr := io.Copy(io.Discard, stream.Body)
		ended <- copyErr
	}()
	if _, err := io.WriteString(process.input, "stop\n"); err != nil {
		t.Fatal(err)
	}
	select {
	case streamErr := <-ended:
		if streamErr != nil {
			t.Logf("live update stream ended with: %v", streamErr)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("live update stream stayed open after shutdown")
	}
	stoppedProcess(t, process)
}

// @scenario specs/behaviours/server-lifecycle.feature: A suspended owner keeps its server running
func TestGoaIntegrationSuspendedOwnerKeepsServer(t *testing.T) {
	owner := exec.CommandContext(context.Background(), "sleep", "60")
	if err := owner.Start(); err != nil {
		t.Fatal(err)
	}
	process := startProcess(t, goaCanonical(t), t.TempDir(), owner.Process.Pid)
	if err := owner.Process.Signal(syscall.SIGSTOP); err != nil {
		t.Fatal(err)
	}
	timer := time.NewTimer(2 * time.Second)
	defer timer.Stop()
	<-timer.C
	if status, _ := request(t, process.ready.URL+"api/info"); status != http.StatusOK {
		t.Fatalf("suspended owner lost its server: %d", status)
	}
	if err := owner.Process.Kill(); err != nil {
		t.Fatal(err)
	}
	if err := owner.Wait(); err == nil {
		t.Fatal("killed owner exited successfully")
	}
	stoppedProcess(t, process)
}

// @scenario specs/behaviours/server-lifecycle.feature: Each start gets a new instance identity and access token
func TestGoaIntegrationEachStartNewIdentity(t *testing.T) {
	root := goaCanonical(t)
	state := t.TempDir()
	first := startProcess(t, root, state, os.Getpid())
	second := startProcess(t, root, state, os.Getpid())
	if first.ready.Instance == second.ready.Instance {
		t.Fatal("two starts shared an instance identity")
	}
	for _, process := range []*processFixture{first, second} {
		parsed, err := url.Parse(process.ready.URL)
		if err != nil {
			t.Fatal(err)
		}
		segments := strings.Split(parsed.Path, "/")
		if len(segments) < 4 || len(segments[2]) != 64 {
			t.Fatalf("access token segment in %q", parsed.Path)
		}
	}
	goaStop(t, first)
	goaStop(t, second)
}

// @scenario specs/behaviours/server-lifecycle.feature: A request with headers over 16 KiB is refused
func TestGoaIntegrationOversizedHeadersRefused(t *testing.T) {
	process := startProcess(t, goaCanonical(t), t.TempDir(), os.Getpid())
	parsed, err := url.Parse(process.ready.URL)
	if err != nil {
		t.Fatal(err)
	}
	conn, err := dial(t, "tcp4", fmt.Sprintf("127.0.0.1:%d", process.ready.Port))
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if closeErr := conn.Close(); closeErr != nil && !errors.Is(closeErr, net.ErrClosed) {
			t.Error(closeErr)
		}
	}()
	raw := fmt.Sprintf("GET %sapi/info HTTP/1.1\r\nHost: 127.0.0.1:%d\r\nX-Filler: %s\r\n\r\n", parsed.Path, process.ready.Port, strings.Repeat("a", 20*1024))
	if _, writeErr := io.WriteString(conn, raw); writeErr != nil {
		t.Fatal(writeErr)
	}
	if deadlineErr := conn.SetReadDeadline(time.Now().Add(5 * time.Second)); deadlineErr != nil {
		t.Fatal(deadlineErr)
	}
	data, err := io.ReadAll(conn)
	if err != nil {
		t.Fatalf("connection not closed after the refusal: %v", err)
	}
	if !strings.HasPrefix(string(data), "HTTP/1.1 431") {
		t.Fatalf("response %q", data)
	}
	goaStop(t, process)
}

// @scenario specs/behaviours/server-lifecycle.feature: An idle connection is closed after 30 seconds
// goaDrainResponse reads one whole response from reader.
func goaDrainResponse(t *testing.T, reader *bufio.Reader) {
	t.Helper()
	response, err := http.ReadResponse(reader, nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := io.ReadAll(response.Body); err != nil {
		t.Fatal(err)
	}
	if err := response.Body.Close(); err != nil {
		t.Fatal(err)
	}
}

func TestGoaIntegrationIdleKeepAliveClosed(t *testing.T) {
	process := startProcess(t, goaCanonical(t), t.TempDir(), os.Getpid())
	parsed, err := url.Parse(process.ready.URL)
	if err != nil {
		t.Fatal(err)
	}
	conn, err := dial(t, "tcp4", fmt.Sprintf("127.0.0.1:%d", process.ready.Port))
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if closeErr := conn.Close(); closeErr != nil && !errors.Is(closeErr, net.ErrClosed) {
			t.Error(closeErr)
		}
	}()
	if _, writeErr := io.WriteString(conn, fmt.Sprintf("GET %sapi/info HTTP/1.1\r\nHost: 127.0.0.1:%d\r\n\r\n", parsed.Path, process.ready.Port)); writeErr != nil {
		t.Fatal(writeErr)
	}
	reader := bufio.NewReader(conn)
	goaDrainResponse(t, reader)
	started := time.Now()
	if err := conn.SetReadDeadline(time.Now().Add(45 * time.Second)); err != nil {
		t.Fatal(err)
	}
	if _, err := reader.ReadByte(); !errors.Is(err, io.EOF) {
		t.Fatalf("idle connection not closed by the server: %v", err)
	}
	if idle := time.Since(started); idle < 25*time.Second {
		t.Fatalf("idle connection closed after %v, before 30 seconds", idle)
	}
	goaStop(t, process)
}

// @scenario specs/behaviours/server-lifecycle.feature: Serve fails when every port from 57300 to 57399 is busy
func TestGoaIntegrationAllPortsBusy(t *testing.T) {
	goaHoldRange(t)
	got := goaCommand(t, "serve", "--root", goaCanonical(t), "--state-dir", t.TempDir(), "--owner-pid", strconv.Itoa(os.Getpid()))
	if got.stdout != "" || got.code != 1 || got.stderr != "media viewer: all media viewer ports 57300–57399 are occupied\n" {
		t.Fatalf("%+v", got)
	}
}

// @scenario specs/behaviours/server-lifecycle.feature: Closing the browser tab leaves the server running
func TestGoaIntegrationClosingTabKeepsServer(t *testing.T) {
	process := startProcess(t, goaCanonical(t), t.TempDir(), os.Getpid())
	ctx, cancel := context.WithCancel(context.Background())
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, process.ready.URL+"api/events?dirs=%5B%5D", nil)
	if err != nil {
		t.Fatal(err)
	}
	stream, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	cancel()
	if err := stream.Body.Close(); err != nil && !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	timer := time.NewTimer(1500 * time.Millisecond)
	defer timer.Stop()
	<-timer.C
	if status, _ := request(t, process.ready.URL+"api/info"); status != http.StatusOK {
		t.Fatalf("server stopped after the tab closed: %d", status)
	}
	goaStop(t, process)
}

// @scenario specs/behaviours/server-lifecycle.feature: Listing another session's server does not change its owner
func TestGoaIntegrationListKeepsOwner(t *testing.T) {
	owner := exec.CommandContext(context.Background(), "sleep", "60")
	if err := owner.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := owner.Process.Kill(); err != nil && !errors.Is(err, os.ErrProcessDone) {
			t.Log(err)
		}
	})
	state := t.TempDir()
	process := startProcess(t, goaCanonical(t), state, owner.Process.Pid)
	got := goaCommand(t, "list", "--state-dir", state)
	var reply struct {
		Servers []readyRecord `json:"servers"`
	}
	if err := json.Unmarshal([]byte(got.stdout), &reply); err != nil {
		t.Fatal(err)
	}
	if got.code != 0 || len(reply.Servers) != 1 || reply.Servers[0].OwnerPID != owner.Process.Pid {
		t.Fatalf("%+v servers=%v", got, reply.Servers)
	}
	_, data := goaFetch(t, mustRequest(t, process.ready.URL+"api/info"))
	var info readyRecord
	if err := json.Unmarshal(data, &info); err != nil {
		t.Fatal(err)
	}
	if info.OwnerPID != owner.Process.Pid {
		t.Fatalf("server reports owner %d, want %d", info.OwnerPID, owner.Process.Pid)
	}
	goaStop(t, process)
}

// @scenario specs/behaviours/workspace-access.feature: Requests with a foreign host header are refused
func TestGoaIntegrationForeignHostRefused(t *testing.T) {
	host := newTestHost(t)
	_, address := fixture(t, host)
	for _, name := range []string{"localhost", "evil.example", "127.0.0.1:1"} {
		req := mustRequest(t, address+"api/info")
		req.Host = name
		response, data := goaFetch(t, req)
		if response.StatusCode != http.StatusForbidden || string(data) != "invalid host\n" {
			t.Fatalf("%s: status=%d body=%q", name, response.StatusCode, data)
		}
	}
}

// @scenario specs/behaviours/workspace-access.feature: Requests from another origin are refused
func TestGoaIntegrationForeignOriginRefused(t *testing.T) {
	host := newTestHost(t)
	_, address := fixture(t, host)
	for _, origin := range []string{"https://evil.example", "http://localhost", "null"} {
		req := mustRequest(t, address+"api/info")
		req.Header.Set("Origin", origin)
		response, data := goaFetch(t, req)
		if response.StatusCode != http.StatusForbidden || string(data) != "invalid origin\n" {
			t.Fatalf("%s: status=%d body=%q", origin, response.StatusCode, data)
		}
	}
}

// @scenario specs/behaviours/workspace-access.feature: Requests outside the access token path are not found
func TestGoaIntegrationRequestsOutsideTokenNotFound(t *testing.T) {
	host := newTestHost(t)
	_, address := fixture(t, host)
	origin := goaOrigin(t, address)
	for _, path := range []string{"/", "/api/info", "/v/not-the-token/api/info"} {
		if status, _ := request(t, origin+path); status != http.StatusNotFound {
			t.Fatalf("%s: status=%d", path, status)
		}
	}
}

// @scenario specs/behaviours/workspace-access.feature: Every response carries the safety headers
func TestGoaIntegrationEveryResponseCarriesSafetyHeaders(t *testing.T) {
	host := newTestHost(t)
	_, address := fixture(t, host)
	foreign := mustRequest(t, address+"api/info")
	foreign.Host = "evil.example"
	for _, req := range []*http.Request{
		mustRequest(t, address),
		mustRequest(t, goaOrigin(t, address)+"/api/info"),
		foreign,
	} {
		response, _ := goaFetch(t, req)
		if response.Header.Get("X-Content-Type-Options") != "nosniff" || response.Header.Get("Cache-Control") != "no-store" || response.Header.Get("Referrer-Policy") != "no-referrer" {
			t.Fatalf("%s: headers=%v", req.URL, response.Header)
		}
	}
}

// @scenario specs/behaviours/workspace-access.feature: The viewer page allows scripts only from its own origin
func TestGoaIntegrationViewerPageScriptPolicy(t *testing.T) {
	host := newTestHost(t)
	_, address := fixture(t, host)
	response, _ := goaFetch(t, mustRequest(t, address))
	if got := goaDirective(response.Header.Get("Content-Security-Policy"), "script-src"); got != "'self'" {
		t.Fatalf("script-src=%q", got)
	}
}

// @scenario specs/behaviours/workspace-access.feature: Remote images may load from any host
func TestGoaIntegrationRemoteImagesAllowed(t *testing.T) {
	host := newTestHost(t)
	_, address := fixture(t, host)
	response, _ := goaFetch(t, mustRequest(t, address))
	sources := strings.Fields(goaDirective(response.Header.Get("Content-Security-Policy"), "img-src"))
	if !containsString(sources, "https:") || !containsString(sources, "http:") {
		t.Fatalf("img-src=%v", sources)
	}
}

// containsString reports whether a list holds the value.
func containsString(list []string, value string) bool {
	return slices.Contains(list, value)
}

// @scenario specs/behaviours/workspace-access.feature: A raw HTML file is served as sandboxed plain text
func TestGoaIntegrationRawHTMLSandboxed(t *testing.T) {
	host := newTestHost(t)
	view, address := fixture(t, host)
	if err := os.WriteFile(filepath.Join(view.root, "page.html"), []byte("<script>bad()</script>"), 0o600); err != nil {
		t.Fatal(err)
	}
	response, data := goaFetch(t, mustRequest(t, address+"api/raw?path=page.html"))
	policy := response.Header.Get("Content-Security-Policy")
	if response.StatusCode != http.StatusOK || response.Header.Get("Content-Type") != "text/plain; charset=utf-8" || !strings.HasPrefix(policy, "sandbox") || string(data) != "<script>bad()</script>" {
		t.Fatalf("status=%d type=%q policy=%q", response.StatusCode, response.Header.Get("Content-Type"), policy)
	}
}

// @scenario specs/behaviours/workspace-access.feature: Raw HTML in a Markdown document is shown as escaped text
func TestGoaIntegrationMarkdownScriptEscaped(t *testing.T) {
	host := newTestHost(t)
	view, address := fixture(t, host)
	if err := os.WriteFile(filepath.Join(view.root, "doc.md"), []byte("# Doc\n\n<script>bad()</script>\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	_, data := goaFetch(t, mustRequest(t, address+"api/file?path=doc.md"))
	var result fileResult
	if err := json.Unmarshal(data, &result); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(result.HTML, "&lt;script&gt;bad()&lt;/script&gt;") || strings.Contains(result.HTML, "<script") {
		t.Fatalf("html=%q", result.HTML)
	}
}

// @scenario specs/behaviours/workspace-access.feature: A caller holding the viewer URL can read workspace files
func TestGoaIntegrationViewerURLReadsFiles(t *testing.T) {
	host := newTestHost(t)
	view, address := fixture(t, host)
	if err := os.WriteFile(filepath.Join(view.root, "notes.md"), []byte("# Notes\n\nsecret words"), 0o600); err != nil {
		t.Fatal(err)
	}
	response, data := goaFetch(t, mustRequest(t, address+"api/file?path=notes.md"))
	var result fileResult
	if err := json.Unmarshal(data, &result); err != nil {
		t.Fatal(err)
	}
	if response.StatusCode != http.StatusOK || result.Path != "notes.md" || result.Name != "notes.md" || !strings.Contains(result.HTML, "secret words") {
		t.Fatalf("status=%d result=%+v", response.StatusCode, result)
	}
}

// @scenario specs/behaviours/workspace-access.feature: Folders are listed before files in case-insensitive name order
func TestGoaIntegrationFoldersFirstCaseInsensitive(t *testing.T) {
	host := newTestHost(t)
	view, address := fixture(t, host)
	for _, dir := range []string{"docs", "Assets"} {
		if err := os.Mkdir(filepath.Join(view.root, dir), 0o700); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range []string{"beta.md", "Alpha.md"} {
		if err := os.WriteFile(filepath.Join(view.root, name), []byte("x"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	entries := goaTree(t, address)
	names := make([]string, 0, len(entries))
	for _, entry := range entries {
		names = append(names, entry.Name)
	}
	if strings.Join(names, ",") != "Assets,docs,Alpha.md,beta.md" {
		t.Fatalf("order=%v", names)
	}
}

// @scenario specs/behaviours/workspace-access.feature: Excluded folder names are left out of the explorer listing
func TestGoaIntegrationExcludedFoldersLeftOutOfListing(t *testing.T) {
	host := newTestHost(t)
	for _, folder := range []string{".git", "node_modules", ".cache", "worktrees"} {
		t.Run(folder, func(t *testing.T) {
			view, address := fixture(t, host)
			if err := os.MkdirAll(filepath.Join(view.root, folder), 0o700); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(filepath.Join(view.root, folder, "inside.md"), []byte("x"), 0o600); err != nil {
				t.Fatal(err)
			}
			for _, entry := range goaTree(t, address) {
				if entry.Name == folder {
					t.Fatalf("listing includes %s", folder)
				}
			}
		})
	}
}

// @scenario specs/behaviours/workspace-access.feature: Excluded folder names are left out of search results
func TestGoaIntegrationExcludedFoldersLeftOutOfSearch(t *testing.T) {
	host := newTestHost(t)
	for _, folder := range []string{".git", "node_modules", ".cache", "worktrees"} {
		t.Run(folder, func(t *testing.T) {
			view, address := fixture(t, host)
			if err := os.MkdirAll(filepath.Join(view.root, folder), 0o700); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(filepath.Join(view.root, folder, "target.md"), []byte("x"), 0o600); err != nil {
				t.Fatal(err)
			}
			_, data := goaFetch(t, mustRequest(t, address+"api/search?q=target"))
			var result struct {
				Entries []searchEntry `json:"entries"`
			}
			if err := json.Unmarshal(data, &result); err != nil {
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
func TestGoaIntegrationOtherHiddenFoldersListed(t *testing.T) {
	host := newTestHost(t)
	view, address := fixture(t, host)
	if err := os.Mkdir(filepath.Join(view.root, ".notes"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(view.root, ".notes", "inside.md"), []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	entries := goaTree(t, address)
	if len(entries) != 1 || entries[0].Name != ".notes" || entries[0].Kind != "directory" {
		t.Fatalf("entries=%v", entries)
	}
}

// @scenario specs/behaviours/workspace-access.feature: A file in an excluded folder is still readable by its path
func TestGoaIntegrationExcludedFolderFileReadable(t *testing.T) {
	host := newTestHost(t)
	view, address := fixture(t, host)
	if err := os.MkdirAll(filepath.Join(view.root, "node_modules", "pkg"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(view.root, "node_modules", "pkg", "readme.md"), []byte("# Readme\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	response, data := goaFetch(t, mustRequest(t, address+"api/file?path="+url.QueryEscape("node_modules/pkg/readme.md")))
	var result fileResult
	if err := json.Unmarshal(data, &result); err != nil {
		t.Fatal(err)
	}
	if response.StatusCode != http.StatusOK || result.Name != "readme.md" || !strings.Contains(result.HTML, "Readme") {
		t.Fatalf("status=%d result=%+v", response.StatusCode, result)
	}
}

// @scenario specs/behaviours/workspace-access.feature: A path that leaves the workspace is refused
func TestGoaIntegrationEscapingPathsRefused(t *testing.T) {
	host := newTestHost(t)
	view, address := fixture(t, host)
	if err := os.WriteFile(filepath.Join(view.root, "notes.md"), []byte("# Notes"), 0o600); err != nil {
		t.Fatal(err)
	}
	for _, value := range []string{"../outside.md", "/etc/hosts", "notes.md%00"} {
		response, data := goaFetch(t, mustRequest(t, address+"api/file?path="+value))
		if response.StatusCode != http.StatusNotFound || string(data) != "file is unavailable\n" {
			t.Fatalf("%q: status=%d body=%q", value, response.StatusCode, data)
		}
	}
}

// @scenario specs/behaviours/workspace-access.feature: A symbolic link that points outside the workspace is refused
func TestGoaIntegrationOutsideSymlinkRefused(t *testing.T) {
	host := newTestHost(t)
	view, address := fixture(t, host)
	outside := filepath.Join(goaCanonical(t), "secret.md")
	if err := os.WriteFile(outside, []byte("# Secret"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(view.root, "alias.md")); err != nil {
		t.Fatal(err)
	}
	response, data := goaFetch(t, mustRequest(t, address+"api/file?path=alias.md"))
	if response.StatusCode != http.StatusNotFound || string(data) != "file is unavailable\n" {
		t.Fatalf("status=%d body=%q", response.StatusCode, data)
	}
}

// @scenario specs/behaviours/workspace-access.feature: A special file in the workspace cannot be viewed
func TestGoaIntegrationSpecialFiles(t *testing.T) {
	host := newTestHost(t)
	for _, row := range []string{"named pipe", "socket file"} {
		t.Run(row, func(t *testing.T) {
			view, address := fixtureAt(t, host, shortSocketDir(t, "special-entry"), true)
			path := filepath.Join(view.root, "special-entry")
			if row == "named pipe" {
				if err := syscall.Mkfifo(path, 0o600); err != nil {
					t.Fatal(err)
				}
			} else {
				listener, err := listen(t, "unix", path)
				if err != nil {
					t.Fatal(err)
				}
				t.Cleanup(func() {
					if err := listener.Close(); err != nil && !errors.Is(err, net.ErrClosed) {
						t.Error(err)
					}
				})
			}
			response, data := goaFetch(t, mustRequest(t, address+"api/file?path=special-entry"))
			if response.StatusCode != http.StatusNotFound || string(data) != "file is unavailable\n" {
				t.Fatalf("status=%d body=%q", response.StatusCode, data)
			}
		})
	}
}

// @scenario specs/behaviours/workspace-access.feature: A file that cannot be shown inline is offered as a download
func TestGoaIntegrationNonInlineFilesOfferedAsDownload(t *testing.T) {
	host := newTestHost(t)
	for _, row := range []struct {
		name    string
		content []byte
	}{
		{"a text file larger than 2 MiB", bytes.Repeat([]byte("a"), previewLimit+1)},
		{"a binary file with a NUL byte", []byte("binary\x00data")},
		{"a text file that is not valid UTF-8", []byte("bad \xff\xfe text")},
	} {
		t.Run(row.name, func(t *testing.T) {
			view, address := fixture(t, host)
			if err := os.WriteFile(filepath.Join(view.root, "sample.dat"), row.content, 0o600); err != nil {
				t.Fatal(err)
			}
			response, data := goaFetch(t, mustRequest(t, address+"api/file?path=sample.dat"))
			var result map[string]any
			if err := json.Unmarshal(data, &result); err != nil {
				t.Fatal(err)
			}
			_, hasHTML := result["html"]
			_, hasText := result["text"]
			if response.StatusCode != http.StatusOK || result["kind"] != "download" || hasHTML || hasText {
				t.Fatalf("status=%d result=%v", response.StatusCode, result)
			}
		})
	}
}
