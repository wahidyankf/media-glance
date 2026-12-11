//go:build integration

package wiring_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestCopiedProductionBinaryServesOfflineAssets(t *testing.T) {
	outside := t.TempDir()
	binary := buildCopiedBinary(t, outside)
	root := filepath.Join(outside, "workspace")
	writeFolders(t, outside, "workspace")
	writeFixtureFile(t, filepath.Join(root, "README.md"), "# Offline\n![asset](image.svg)\n```mermaid\ngraph TD\nA[\"$$x$$\"] --> B\n```\n")
	writeFixtureFile(t, filepath.Join(root, "image.svg"), `<svg xmlns="http://www.w3.org/2000/svg"/>`)
	state := filepath.Join(outside, "state")
	copied := startCopiedBinary(t, binary, root, state, outside)
	record := copied.awaitReady(t)
	address, _, _ := strings.Cut(record.URL, "?")
	for _, check := range []struct{ route, want string }{
		{"api/file?path=README.md", `class=\"mermaid`},
		{"vendor/mermaid.esm.min.mjs", "import"},
		{"vendor/chunks/mermaid.esm.min/katex-C5OPUE3Q.mjs", "0.18.3"},
		{"api/raw?path=image.svg", "<svg"},
	} {
		status, data := request(t, address+check.route)
		if status != 200 || !strings.Contains(string(data), check.want) {
			t.Fatalf("offline %s status=%d missing %q", check.route, status, check.want)
		}
	}
	copied.stop(t)
	entries, err := os.ReadDir(state)
	if err != nil || len(entries) != 0 {
		t.Fatalf("registry cleanup entries=%v err=%v", entries, err)
	}
}

// buildCopiedBinary builds the release binary into outside and returns its path.
func buildCopiedBinary(t *testing.T, outside string) string {
	t.Helper()
	binary := filepath.Join(outside, "media-glance")
	buildContext, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	// The release binary is the module's root package.
	build := exec.CommandContext(buildContext, "go", "build", "-trimpath", "-o", binary, "../..") //nolint:gosec // G204: the test builds and runs this module's binary
	if output, e := build.CombinedOutput(); e != nil {
		t.Fatalf("build isolated binary: %v\n%s", e, output)
	}
	return binary
}

// copiedBinary is a running copied binary: its owner input, its output, its error text, and its exit.
type copiedBinary struct {
	input  io.WriteCloser
	output io.Reader
	stderr *bytes.Buffer
	done   chan error
}

// startCopiedBinary starts binary serving root from outside, with no developer tool on its path, and stops it when
// the test ends.
func startCopiedBinary(t *testing.T, binary, root, state, outside string) *copiedBinary {
	t.Helper()
	command := exec.CommandContext(context.Background(), binary, "serve", "--root", root, "--state-dir", state, "--owner-pid", strconv.Itoa(os.Getpid())) //nolint:gosec // G204: the test builds and runs this module's binary
	command.Dir = outside
	// No developer tool can be found by the copied server process.
	command.Env = append(os.Environ(), "PATH="+filepath.Join(outside, "empty-path"))
	input, err := command.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	output, err := command.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	copied := &copiedBinary{input: input, output: output, stderr: &bytes.Buffer{}, done: make(chan error, 1)}
	command.Stderr = copied.stderr
	if startErr := command.Start(); startErr != nil {
		t.Fatal(startErr)
	}
	go func() { copied.done <- command.Wait(); close(copied.done) }()
	t.Cleanup(func() {
		if closeErr := input.Close(); closeErr != nil {
			t.Logf("input already closed: %v", closeErr)
		}
		if killErr := command.Process.Kill(); killErr != nil && !errors.Is(killErr, os.ErrProcessDone) {
			t.Error(killErr)
		}
		select {
		case waitErr := <-copied.done:
			if waitErr != nil {
				t.Logf("copied process exit: %v", waitErr)
			}
		case <-time.After(5 * time.Second):
			t.Error("copied process cleanup timeout")
		}
	})
	return copied
}

// awaitReady reads the binary's readiness record.
func (c *copiedBinary) awaitReady(t *testing.T) readyRecord {
	t.Helper()
	ready := make(chan readyRecord, 1)
	decodeError := make(chan error, 1)
	go func() {
		var record readyRecord
		if decodeErr := json.NewDecoder(c.output).Decode(&record); decodeErr != nil {
			decodeError <- decodeErr
			return
		}
		ready <- record
	}()
	select {
	case record := <-ready:
		return record
	case receivedErr := <-decodeError:
		t.Fatal(receivedErr)
	case <-time.After(10 * time.Second):
		t.Fatal("copied binary readiness timeout")
	}
	return readyRecord{}
}

// stop asks the binary to stop and checks that it exits cleanly.
func (c *copiedBinary) stop(t *testing.T) {
	t.Helper()
	if _, writeErr := io.WriteString(c.input, "stop\n"); writeErr != nil {
		t.Fatal(writeErr)
	}
	select {
	case receivedErr := <-c.done:
		if receivedErr != nil {
			t.Fatalf("copied binary stop: %v %s", receivedErr, c.stderr.String())
		}
	case <-time.After(10 * time.Second):
		t.Fatal("copied binary shutdown timeout")
	}
}
