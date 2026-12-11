//go:build integration

package wiring_test

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/wahidyankf/media-glance/internal/domain/registry"
)

func TestServeProcessHelper(t *testing.T) {
	host := newTestHost(t)
	if os.Getenv("MEDIA_VIEWER_TEST_HELPER") != "1" {
		return
	}
	for i, arg := range os.Args {
		if arg == "--" {
			if err := host.run(os.Args[i+1:], os.Stdin, os.Stdout); err != nil {
				t.Fatal(err)
			}
			return
		}
	}
	t.Fatal("helper command missing")
}

type processFixture struct {
	cmd   *exec.Cmd
	input io.WriteCloser
	ready readyRecord
	done  <-chan error
	state string
}

func startProcess(t *testing.T, root, state string, owner int) *processFixture {
	t.Helper()
	return startProcessWithInitial(t, root, state, owner, "")
}

// awaitReadyRecord decodes the readiness record from output, failing after five seconds.
func awaitReadyRecord(t *testing.T, output io.Reader) readyRecord {
	t.Helper()
	readyChannel := make(chan readyRecord, 1)
	decodeErrors := make(chan error, 1)
	go func() {
		var record readyRecord
		if err := json.NewDecoder(output).Decode(&record); err != nil {
			decodeErrors <- err
			return
		}
		readyChannel <- record
	}()
	select {
	case record := <-readyChannel:
		return record
	case err := <-decodeErrors:
		t.Fatal(err)
	case <-time.After(5 * time.Second):
		t.Fatal("server readiness timed out")
	}
	return readyRecord{}
}

func startProcessWithInitial(t *testing.T, root, state string, owner int, initial string) *processFixture {
	t.Helper()
	command := exec.CommandContext(context.Background(), os.Args[0], "-test.run=^TestServeProcessHelper$", "--", "serve", "--root", root, "--state-dir", state, "--owner-pid", strconv.Itoa(owner), "--initial-file", initial) //nolint:gosec // G204: the test re-runs its own binary
	command.Env = append(os.Environ(), "MEDIA_VIEWER_TEST_HELPER=1")
	input, err := command.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	output, err := command.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := command.Start(); err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() { done <- command.Wait() }()
	process := &processFixture{cmd: command, input: input, done: done, state: state}
	t.Cleanup(func() {
		if err := input.Close(); err != nil {
			t.Logf("fixture input already closed: %v", err)
		}
		if err := command.Process.Kill(); err != nil && !errors.Is(err, os.ErrProcessDone) {
			t.Logf("fixture already stopped: %v", err)
		}
	})
	process.ready = awaitReadyRecord(t, output)
	if process.ready.Type != "ready" || process.ready.Version != 1 || !registry.ValidIdentity(process.ready.Instance) {
		t.Fatalf("invalid ready: %+v", process.ready)
	}
	return process
}

func stoppedProcess(t *testing.T, process *processFixture) {
	t.Helper()
	select {
	case err := <-process.done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("server shutdown timed out")
	}
	if _, err := os.Stat(filepath.Join(process.state, process.ready.Instance+".json")); !os.IsNotExist(err) {
		t.Fatalf("registry cleanup: %v", err)
	}
}

// @scenario specs/behaviours/server-lifecycle.feature: The registry record is removed when the server stops
func TestProcessEOFStopAndIndependentSessions(t *testing.T) {
	host := newTestHost(t)
	root := t.TempDir()
	state := t.TempDir()
	first := startProcess(t, root, state, os.Getpid())
	second := startProcess(t, root, state, os.Getpid())
	if first.ready.Port == second.ready.Port {
		t.Fatal("sessions shared port")
	}
	if err := first.input.Close(); err != nil {
		t.Fatal(err)
	}
	stoppedProcess(t, first)
	if status, _ := request(t, second.ready.URL+"api/info"); status != 200 {
		t.Fatal("closing first stopped second")
	}
	if _, err := io.WriteString(second.input, "stop\n"); err != nil {
		t.Fatal(err)
	}
	stoppedProcess(t, second)
	third := startProcess(t, root, state, os.Getpid())
	if err := host.run([]string{"stop", "--state-dir", state, "--instance", third.ready.Instance}, io.NopCloser(strings.NewReader("")), io.Discard); err != nil {
		t.Fatal(err)
	}
	stoppedProcess(t, third)
}

func TestOwnerSuspensionAndDeath(t *testing.T) {
	owner := exec.CommandContext(context.Background(), "sleep", "60")
	if err := owner.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := owner.Process.Kill(); err != nil && !errors.Is(err, os.ErrProcessDone) {
			t.Logf("owner already stopped: %v", err)
		}
	})
	process := startProcess(t, t.TempDir(), t.TempDir(), owner.Process.Pid)
	if err := owner.Process.Signal(syscall.SIGSTOP); err != nil {
		t.Fatal(err)
	}
	timer := time.NewTimer(1200 * time.Millisecond)
	defer timer.Stop()
	<-timer.C
	if status, _ := request(t, process.ready.URL+"api/info"); status != 200 {
		t.Fatal("suspended living owner lost server")
	}
	if err := owner.Process.Kill(); err != nil {
		t.Fatal(err)
	}
	if err := owner.Wait(); err == nil {
		t.Fatal("killed owner exited successfully")
	}
	stoppedProcess(t, process)
}
