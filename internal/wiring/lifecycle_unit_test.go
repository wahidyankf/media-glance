package wiring_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"os"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/wahidyankf/media-glance/internal/testkit"
)

func prepareServe(t *testing.T, host *testHost) {
	t.Helper()
	fakeHost(t, host)
	host.Kill = func(int, syscall.Signal) error { return nil }
	host.Listen = testkit.ListenAt(func(string) (*testkit.Listener, error) { return &testkit.Listener{}, nil })
	host.Notify = func(c context.Context, _ ...os.Signal) (context.Context, context.CancelFunc) {
		return context.WithCancel(c)
	}
	host.Request = func(_ *http.Request, _ time.Duration) (*http.Response, error) {
		record, e := host.newRecord("/workspace", 57300, 1, "")
		if e != nil {
			t.Fatal(e)
		}
		var b bytes.Buffer
		if e := writeReady(&b, record.Ready); e != nil {
			t.Fatal(e)
		}
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(&b)}, nil
	}
}
func writeReady(w io.Writer, r readyRecord) error { return json.NewEncoder(w).Encode(r) }
func TestCLIValidationAndVersion(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	fakeHost(t, host)
	input := io.NopCloser(strings.NewReader(""))
	var b bytes.Buffer
	if e := host.run([]string{"version", "--json"}, input, &b); e != nil || !strings.Contains(b.String(), `"protocol":1`) || !strings.Contains(b.String(), `"version":"v0.6.0"`) {
		t.Fatalf("%s %v", b.String(), e)
	}
	for _, args := range [][]string{nil, {"version"}, {"version", "other"}, {"list", "--bad"}, {"list"}, {"list", "--state-dir", "/state", "positional"}, {"stop", "--state-dir", "/state"}, {"what", "--state-dir", "/state"}, {"serve", "--state-dir", "/state"}, {"serve", "--state-dir", "/state", "--root", "/missing", "--owner-pid", "1"}, {"serve", "--state-dir", "/state", "--root", "/workspace/z.txt", "--owner-pid", "1"}, {"serve", "--state-dir", "/state", "--root", "/workspace", "--owner-pid", "1", "--initial-file", "relative"}} {
		if e := host.run(args, input, io.Discard); e == nil {
			t.Fatalf("accepted %v", args)
		}
	}
	if e := host.run([]string{"version", "--json"}, input, errorWriter{}); e == nil {
		t.Fatal("output failure")
	}
	checkCommandFailures(t, host, input)
	host.exit = func(code int) {
		if code != 1 {
			t.Fatal(code)
		}
	}
	host.Args = nil
	host.main()
}

// checkCommandFailures checks list, stop, and serve against a missing or failing state directory and root.
func checkCommandFailures(t *testing.T, host *testHost, input io.ReadCloser) {
	t.Helper()
	host.ReadDir = func(string) ([]os.DirEntry, error) { return nil, os.ErrNotExist }
	if e := host.run([]string{"list", "--state-dir", "/state"}, input, io.Discard); e != nil {
		t.Fatal(e)
	}
	host.ReadDir = func(string) ([]os.DirEntry, error) { return nil, errBoundary }
	if e := host.run([]string{"list", "--state-dir", "/state"}, input, io.Discard); e == nil {
		t.Fatal("list failure")
	}
	id := "01234567-0123-0123-0123-012345678901"
	if e := host.run([]string{"stop", "--state-dir", "/state", "--instance", id}, input, io.Discard); e == nil {
		t.Fatal("stop missing")
	}
	host.Eval = func(s string) (string, error) { return s, nil }
	host.Stat = func(string) (fs.FileInfo, error) { return nil, errBoundary }
	if e := host.run([]string{"serve", "--state-dir", "/state", "--root", "/workspace", "--owner-pid", "1"}, input, io.Discard); e == nil {
		t.Fatal("stat")
	}
}

// @scenario specs/behaviours/server-lifecycle.feature: Serve binds the loopback address on the first free port
func TestListenPortAllocation(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	fakeHost(t, host)
	calls := 0
	host.Listen = testkit.ListenAt(func(address string) (*testkit.Listener, error) {
		calls++
		if calls == 1 {
			return nil, syscall.EADDRINUSE
		}
		if address != "127.0.0.1:57301" {
			t.Fatal(address)
		}
		return &testkit.Listener{}, nil
	})
	l, p, e := host.listenPort()
	if e != nil || p != 57301 {
		t.Fatal(p, e)
	}
	if e := l.Close(); e != nil {
		t.Fatal(e)
	}
	host.Listen = testkit.ListenFailing(errBoundary)
	if _, _, e := host.listenPort(); e == nil {
		t.Fatal("bind failure")
	}
	host.Listen = testkit.ListenFailing(syscall.EADDRINUSE)
	if _, _, e := host.listenPort(); e == nil {
		t.Fatal("exhaustion")
	}
}

func TestServeMemoryBoundaries(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	prepareServe(t, host)
	if e := host.serve(context.Background(), "/workspace", "/state", 1, io.NopCloser(strings.NewReader("stop\n")), io.Discard); e != nil {
		t.Fatal(e)
	}
	if e := host.serve(context.Background(), "/workspace", "/state", 1, io.NopCloser(strings.NewReader("ignored\n")), io.Discard); e != nil {
		t.Fatal(e)
	}
	host.Request = func(*http.Request, time.Duration) (*http.Response, error) { return nil, errBoundary }
	if e := host.serve(context.Background(), "/workspace", "/state", 1, io.NopCloser(strings.NewReader("")), io.Discard); e == nil {
		t.Fatal("probe")
	}
	host.Kill = func(int, syscall.Signal) error { return errBoundary }
	if e := host.serve(context.Background(), "/workspace", "/state", 1, io.NopCloser(strings.NewReader("")), io.Discard); e == nil {
		t.Fatal("owner")
	}
	host.Kill = func(int, syscall.Signal) error { return nil }
	host.Listen = testkit.ListenFailing(errBoundary)
	if e := host.serve(context.Background(), "/workspace", "/state", 1, io.NopCloser(strings.NewReader("")), io.Discard); e == nil {
		t.Fatal("listener")
	}
}

// fakeDescriptor stands in for an inherited ownership pipe. It has a descriptor
// and a name, but no operating-system resource behind them.
type fakeDescriptor struct {
	readStream

	name string
}

func (f *fakeDescriptor) Fd() uintptr  { return 0 }
func (f *fakeDescriptor) Name() string { return f.name }

func TestCLIFocusedFileSelection(t *testing.T) {
	t.Parallel()

	for _, initial := range []string{"", "/workspace/docs/a.md", "/outside/missing"} {
		t.Run(initial, func(t *testing.T) {
			t.Parallel()

			host := newTestHost(t)
			prepareServe(t, host)
			host.Kill = func(int, syscall.Signal) error { return errBoundary }
			args := []string{"serve", "--state-dir", "/state", "--root", "/workspace", "--owner-pid", "1"}
			if initial != "" {
				args = append(args, "--initial-file", initial)
			}
			if e := host.run(args, io.NopCloser(strings.NewReader("")), io.Discard); !errors.Is(e, errBoundary) {
				t.Fatal(e)
			}
		})
	}
	host := newTestHost(t)
	prepareServe(t, host)
	host.Rel = func(string, string) (string, error) { return "", errBoundary }
	if e := host.run([]string{"serve", "--state-dir", "/state", "--root", "/workspace", "--owner-pid", "1", "--initial-file", "/workspace/docs/a.md"}, io.NopCloser(strings.NewReader("")), io.Discard); e == nil {
		t.Fatal("relative path")
	}
}

func TestServeFailureAndOwnerDeath(t *testing.T) {
	t.Parallel()

	setups := serveFailureSetups()
	for _, mode := range []string{"input-error", "input-close", "random", "registry", "output", "serve-error", "owner-death", "cleanup-error", "interrupt-error"} {
		t.Run(mode, func(t *testing.T) {
			t.Parallel()

			host := newTestHost(t)
			prepareServe(t, host)
			run := &serveFailure{input: io.NopCloser(strings.NewReader("")), output: io.Discard}
			setups[mode](t, host, run)
			err := host.serve(context.Background(), "/workspace", "/state", 1, run.input, run.output)
			if run.expect != (err != nil) {
				t.Fatalf("%s: %v", mode, err)
			}
			if mode == "serve-error" {
				checkAcceptError(t, run.accepted, err)
			}
		})
	}
}

// serveFailure is one serve run in a failure mode: its owner input and output, whether serve must fail, and, for
// an accept failure, the signal that the listener was asked to accept.
type serveFailure struct {
	input    io.ReadCloser
	output   io.Writer
	expect   bool
	accepted <-chan struct{}
}

// serveFailureSetups returns how each failure mode prepares its host and run.
func serveFailureSetups() map[string]func(*testing.T, *testHost, *serveFailure) {
	return map[string]func(*testing.T, *testHost, *serveFailure){
		"input-error": func(_ *testing.T, _ *testHost, run *serveFailure) {
			run.input = &readStream{Reader: bytes.NewReader(nil), errorRead: errBoundary}
		},
		"input-close": func(_ *testing.T, _ *testHost, run *serveFailure) {
			run.input = &readStream{Reader: bytes.NewReader(nil), closeErr: errBoundary}
		},
		"random": func(_ *testing.T, host *testHost, run *serveFailure) {
			host.Random = func([]byte) (int, error) { return 0, errBoundary }
			run.expect = true
		},
		"registry": func(_ *testing.T, host *testHost, run *serveFailure) {
			host.Mkdir = func(string, fs.FileMode) error { return errBoundary }
			run.input = &readStream{Reader: bytes.NewReader(nil), closeErr: errBoundary}
			run.expect = true
		},
		"output": func(_ *testing.T, _ *testHost, run *serveFailure) {
			run.output = errorWriter{}
			run.expect = true
		},
		"serve-error": func(t *testing.T, host *testHost, run *serveFailure) {
			t.Helper()
			// Keep the owner alive until Accept actually returns its error.
			// Immediate EOF could otherwise close http.Server before Serve
			// starts, correctly producing ErrServerClosed without any Accept.
			run.input = openOwnerPipe(t)
			attempted := make(chan struct{})
			run.accepted = attempted
			host.Listen = testkit.ListenAt(func(string) (*testkit.Listener, error) {
				return &testkit.Listener{Err: errBoundary, Accepted: attempted}, nil
			})
			run.expect = true
		},
		"owner-death": func(t *testing.T, host *testHost, run *serveFailure) {
			t.Helper()
			run.input = openOwnerPipe(t)
			calls := 0
			host.Kill = func(int, syscall.Signal) error {
				calls++
				if calls > 1 {
					return syscall.ESRCH
				}
				return nil
			}
			ticks := make(chan time.Time, 1)
			ticks <- time.Time{}
			host.Ticker = func(time.Duration) *time.Ticker { return &time.Ticker{C: ticks} }
		},
		"cleanup-error": func(_ *testing.T, host *testHost, _ *serveFailure) {
			host.Remove = func(name string) error {
				if strings.HasSuffix(name, ".json") {
					return errBoundary
				}
				return nil
			}
		},
		"interrupt-error": func(_ *testing.T, host *testHost, run *serveFailure) {
			host.Dup = func(int) (int, error) { return 0, errBoundary }
			run.input = &fakeDescriptor{name: "pipe"}
			run.expect = true
		},
	}
}

// openOwnerPipe returns the reading end of an owner pipe that stays open until the test ends.
func openOwnerPipe(t *testing.T) io.ReadCloser {
	t.Helper()
	reader, writer := io.Pipe()
	t.Cleanup(func() {
		if e := writer.Close(); e != nil {
			t.Error(e)
		}
	})
	return reader
}

// checkAcceptError checks that the listener was asked to accept and that its failure was returned.
func checkAcceptError(t *testing.T, accepted <-chan struct{}, err error) {
	t.Helper()
	select {
	case <-accepted:
	default:
		t.Fatal("listener never attempted Accept")
	}
	if !errors.Is(err, errBoundary) {
		t.Fatalf("Accept error was not returned: %v", err)
	}
}

func TestServeCloseFailuresReportedAndWaited(t *testing.T) {
	t.Parallel()

	for _, startup := range []bool{false, true} {
		t.Run(strconv.FormatBool(startup), func(t *testing.T) {
			t.Parallel()

			host := newTestHost(t)
			prepareServe(t, host)
			host.Server = func(http.Handler) serverLifecycle {
				return &testkit.Server{Wait: true, CloseErr: errBoundary}
			}
			if startup {
				host.Request = func(*http.Request, time.Duration) (*http.Response, error) { return nil, errBoundary }
			}
			e := host.serve(context.Background(), "/workspace", "/state", 1, io.NopCloser(strings.NewReader("")), io.Discard)
			if startup != (e != nil) {
				t.Fatal(e)
			}
		})
	}
}

func TestListenerCleanupFailure(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	prepareServe(t, host)
	host.Listen = testkit.ListenAt(func(string) (*testkit.Listener, error) {
		return &testkit.Listener{CloseErr: errBoundary}, nil
	})
	host.Random = func([]byte) (int, error) { return 0, errBoundary }
	if e := host.serve(context.Background(), "/workspace", "/state", 1, io.NopCloser(strings.NewReader("")), io.Discard); e == nil {
		t.Fatal("random error lost")
	}
}
