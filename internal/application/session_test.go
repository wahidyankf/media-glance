package application_test

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/wahidyankf/media-glance/internal/application"
	"github.com/wahidyankf/media-glance/internal/domain/registry"
	"github.com/wahidyankf/media-glance/internal/testkit"
)

// processDouble answers for the owner process; alive returns each answer in turn, then the last one.
type processDouble struct {
	mu      sync.Mutex
	answers []error
}

func (p *processDouble) Self() int { return 2 }

func (p *processDouble) Alive(int) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	if len(p.answers) == 0 {
		return nil
	}
	answer := p.answers[0]
	if len(p.answers) > 1 {
		p.answers = p.answers[1:]
	}
	return answer
}

func (p *processDouble) NotifyContext(ctx context.Context) (context.Context, context.CancelFunc) {
	return context.WithCancel(ctx)
}

// sessionHarness runs sessions against doubles of every port.
type sessionHarness struct {
	deps      application.SessionDeps
	files     *testkit.FS
	workspace *testkit.Workspace
	store     *memoryStore
	client    *viewerDouble
	diag      *testkit.Diag
	clock     *testkit.Clock
	procs     *processDouble
	serveErr  error
	closeErr  error
	listenErr error
	served    chan application.Session
}

func newSessionHarness(t *testing.T) *sessionHarness {
	t.Helper()
	harness := &sessionHarness{
		files: testkit.NewFS(), store: newMemoryStore(), client: &viewerDouble{}, diag: &testkit.Diag{},
		clock: &testkit.Clock{Ticks: make(chan time.Time)}, procs: &processDouble{},
		served: make(chan application.Session, 1),
	}
	harness.workspace = harness.files.Workspace()
	harness.deps = application.SessionDeps{
		Paths: harness.files.Paths(), Processes: harness.procs,
		OwnerPipe: func(input io.ReadCloser) (io.ReadCloser, error) { return input, nil },
		Listen:    harness.listen, Entropy: strings.NewReader(strings.Repeat("s", 64)), Clock: harness.clock,
		Workspaces: func(string) (application.Workspace, error) { return harness.workspace, nil },
		Registry:   application.NewRegistry(harness.store, harness.client), Render: testkit.Renderer{},
		Subscribe: func() (*application.Subscription, error) {
			_, _, sub := testkit.Subscription()
			return sub, nil
		},
		Diag: harness.diag,
	}
	return harness
}

func (h *sessionHarness) listen() (*application.Endpoint, error) {
	if h.listenErr != nil {
		return nil, h.listenErr
	}
	return &application.Endpoint{
		Port: 57300,
		Bind: func(session application.Session) *application.Server {
			closed := make(chan struct{})
			var once sync.Once
			h.served <- session
			return &application.Server{
				Serve: func() error {
					if h.serveErr != nil {
						return h.serveErr
					}
					<-closed
					return nil
				},
				Close: func() error {
					once.Do(func() { close(closed) })
					return h.closeErr
				},
			}
		},
		Close: func() error { return h.closeErr },
	}, nil
}

// stopOnReady returns an owner pipe and a ready callback that writes "stop" to it.
func stopOnReady(readies *[]registry.Ready) (io.ReadCloser, func(registry.Ready) error) {
	reader, writer := io.Pipe()
	return reader, func(ready registry.Ready) error {
		*readies = append(*readies, ready)
		go func() {
			if _, err := io.WriteString(writer, "stop\n"); err != nil {
				return
			}
		}()
		return nil
	}
}

func TestSessionServesUntilTheOwnerSaysStop(t *testing.T) {
	t.Parallel()

	harness := newSessionHarness(t)
	var readies []registry.Ready
	input, ready := stopOnReady(&readies)
	err := application.NewSessions(harness.deps).Run(context.Background(), application.RunCommand{
		State: "/state", Root: "/workspace", Owner: 1, Selected: "README.md", Input: input, Ready: ready,
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(readies) != 1 || !strings.HasSuffix(readies[0].URL, "?file=README.md") || readies[0].PID != 2 {
		t.Fatalf("ready = %+v", readies)
	}
	if len(harness.store.removed) != 1 || harness.store.removed[0] != readies[0].Instance {
		t.Fatalf("record not removed: %v", harness.store.removed)
	}
	session := <-harness.served
	if session.Browser.Root() != "/workspace" || session.Watcher == nil || session.Record.Instance != readies[0].Instance {
		t.Fatalf("session = %+v", session)
	}
	session.Stop()
}

func TestSessionEndsWhenTheOwnerExitsOrItsPipeEnds(t *testing.T) {
	t.Parallel()

	harness := newSessionHarness(t)
	harness.procs.answers = []error{nil, application.ErrProcessGone}
	reader, writer := io.Pipe()
	t.Cleanup(func() {
		if err := writer.Close(); err != nil {
			t.Error(err)
		}
	})
	err := application.NewSessions(harness.deps).Run(context.Background(), application.RunCommand{
		State: "/state", Root: "/workspace", Owner: 1, Input: reader, Selected: "",
		Ready: func(registry.Ready) error {
			go func() { harness.clock.Ticks <- time.Time{} }()
			return nil
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	h2 := newSessionHarness(t)
	h2.procs.answers = []error{nil, testkit.ErrBoundary}
	err = application.NewSessions(h2.deps).Run(context.Background(), application.RunCommand{
		State: "/state", Root: "/workspace", Owner: 1, Input: io.NopCloser(strings.NewReader("other\n")), Selected: "",
		Ready: func(registry.Ready) error { return nil },
	})
	if err != nil {
		t.Fatal(err)
	}
}

func TestSessionStartupFailures(t *testing.T) {
	t.Parallel()

	cases := map[string]struct {
		adapt func(h *sessionHarness)
		want  string
	}{
		"owner pipe": {func(h *sessionHarness) {
			h.deps.OwnerPipe = func(io.ReadCloser) (io.ReadCloser, error) { return nil, testkit.ErrBoundary }
		}, "injected boundary failure"},
		"owner gone": {
			func(h *sessionHarness) { h.procs.answers = []error{testkit.ErrBoundary} },
			"owner process is unavailable: injected boundary failure",
		},
		"listen":  {func(h *sessionHarness) { h.listenErr = testkit.ErrBoundary }, "injected boundary failure"},
		"entropy": {func(h *sessionHarness) { h.deps.Entropy = strings.NewReader("") }, "draw identity: EOF"},
		"workspace": {func(h *sessionHarness) {
			h.deps.Workspaces = func(string) (application.Workspace, error) { return nil, testkit.ErrBoundary }
		}, "open workspace: injected boundary failure"},
		"probe": {func(h *sessionHarness) {
			h.client.answer = func(registry.Record) (registry.Ready, error) { return registry.Ready{}, testkit.ErrBoundary }
		}, "injected boundary failure"},
		"publish": {func(h *sessionHarness) { h.store.publishErr = testkit.ErrBoundary }, "injected boundary failure"},
		"serve":   {func(h *sessionHarness) { h.serveErr = testkit.ErrBoundary }, "injected boundary failure"},
	}
	for name, test := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			harness := newSessionHarness(t)
			test.adapt(harness)
			reader, writer := io.Pipe()
			defer func() {
				if err := writer.Close(); err != nil {
					t.Error(err)
				}
			}()
			err := application.NewSessions(harness.deps).Run(context.Background(), application.RunCommand{
				State: "/state", Root: "/workspace", Owner: 1, Input: reader, Selected: "",
				Ready: func(registry.Ready) error { return nil },
			})
			if err == nil || err.Error() != test.want {
				t.Fatalf("error = %v, want %s", err, test.want)
			}
		})
	}
}

func TestSessionReportsCleanupFailures(t *testing.T) {
	t.Parallel()

	harness := newSessionHarness(t)
	harness.closeErr = testkit.ErrBoundary
	harness.workspace.CloseErr = testkit.ErrBoundary
	harness.store.removeErr = testkit.ErrBoundary
	input := &failingInput{Reader: strings.NewReader("")}
	err := application.NewSessions(harness.deps).Run(context.Background(), application.RunCommand{
		State: "/state", Root: "/workspace", Owner: 1, Input: input, Selected: "",
		Ready: func(registry.Ready) error { return testkit.ErrBoundary },
	})
	if !errors.Is(err, testkit.ErrBoundary) {
		t.Fatalf("ready failure: %v", err)
	}
	want := []string{
		"owner input close: injected boundary failure", "server close: injected boundary failure",
		"registry cleanup: injected boundary failure", "workspace close: injected boundary failure",
		"listener close: injected boundary failure", "owner input cleanup: injected boundary failure",
	}
	for _, line := range want {
		if !slices.Contains(harness.diag.Lines, line) {
			t.Errorf("missing report %q in %q", line, harness.diag.Lines)
		}
	}
	other := newSessionHarness(t)
	scanFailure := &failingInput{Reader: errReader{}, closeErr: fs.ErrClosed}
	err = application.NewSessions(other.deps).Run(context.Background(), application.RunCommand{
		State: "/state", Root: "/workspace", Owner: 1, Input: scanFailure, Selected: "",
		Ready: func(registry.Ready) error { return nil },
	})
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Contains(other.diag.Lines, "owner input: injected boundary failure") {
		t.Fatalf("scan failure report: %q", other.diag.Lines)
	}
}

func TestServeResolvesTheRootAndInitialFile(t *testing.T) {
	t.Parallel()

	cases := map[string]struct {
		root, initial string
		adapt         func(h *sessionHarness)
		want          string
		file          string
	}{
		"initial":         {root: "/workspace", initial: "/workspace/docs/a.md", file: "?file=docs%2Fa.md"},
		"readme fallback": {root: "/workspace", initial: "/workspace/missing.md", file: "?file=README.md"},
		"outside": {root: "/workspace", initial: "/elsewhere.md", file: "?file=README.md", adapt: func(h *sessionHarness) {
			eval := h.files.Eval
			h.files.Eval = func(name string) (string, error) {
				if name == "/elsewhere.md" {
					return name, nil
				}
				return eval(name)
			}
		}},
		"no readme": {root: "/workspace", adapt: func(h *sessionHarness) { delete(h.files.Files, "README.md") }, file: "/"},
		"root eval": {root: "/missing", want: "workspace: open missing: file does not exist"},
		"root stat": {root: "/workspace", want: "injected boundary failure", adapt: func(h *sessionHarness) {
			h.files.Stat = func(string) (fs.FileInfo, error) { return nil, testkit.ErrBoundary }
		}},
		"root file":        {root: "/workspace/z.txt", want: application.ErrRootNotDirectory.Error()},
		"relative initial": {root: "/workspace", initial: "docs/a.md", want: application.ErrInitialRelative.Error()},
		"initial rel": {
			root: "/workspace", initial: "/workspace/z.txt", want: "injected boundary failure",
			adapt: func(h *sessionHarness) {
				h.files.Rel = func(string, string) (string, error) { return "", testkit.ErrBoundary }
			},
		},
	}
	for name, test := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			harness := newSessionHarness(t)
			if test.adapt != nil {
				test.adapt(harness)
			}
			var readies []registry.Ready
			input, ready := stopOnReady(&readies)
			err := application.NewSessions(harness.deps).Serve(context.Background(), application.ServeCommand{
				State: "/state", Root: test.root, Owner: 1, Initial: test.initial, Input: input, Ready: ready,
			})
			if test.want != "" {
				if err == nil || err.Error() != test.want {
					t.Fatalf("error = %v, want %s", err, test.want)
				}
				return
			}
			if err != nil || len(readies) != 1 || !strings.HasSuffix(readies[0].URL, test.file) {
				t.Fatalf("ready = %+v, %v; want suffix %s", readies, err, test.file)
			}
		})
	}
}

// failingInput is an owner pipe whose close fails.
type failingInput struct {
	io.Reader

	closeErr error
}

func (f *failingInput) Close() error {
	if f.closeErr != nil {
		return f.closeErr
	}
	return testkit.ErrBoundary
}

// errReader fails every read.
type errReader struct{}

func (errReader) Read([]byte) (int, error) { return 0, testkit.ErrBoundary }
