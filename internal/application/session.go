package application

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/wahidyankf/media-glance/internal/domain/registry"
)

const (
	ownerPoll   = time.Second
	readmeName  = "README.md"
	stopCommand = "stop"
	workerCount = 3
)

// The errors of a serve command whose workspace or initial file is unusable.
var (
	ErrRootNotDirectory = errors.New("workspace root is not a directory")
	ErrInitialRelative  = errors.New("initial-file must be absolute or empty")
)

// SessionDeps are the ports a serving viewer uses.
type SessionDeps struct {
	Paths      Paths
	Processes  Processes
	OwnerPipe  func(input io.ReadCloser) (io.ReadCloser, error)
	Listen     func() (*Endpoint, error)
	Entropy    io.Reader
	Clock      Clock
	Workspaces func(root string) (Workspace, error)
	Registry   *Registry
	Render     Renderer
	Subscribe  func() (*Subscription, error)
	Diag       Diagnostics
}

// Sessions runs viewers.
type Sessions struct {
	deps SessionDeps
}

// NewSessions returns sessions over deps.
func NewSessions(deps SessionDeps) *Sessions {
	return &Sessions{deps: deps}
}

// ServeCommand asks for a viewer of the workspace at Root, owned by the process Owner. Initial is an absolute file
// to open first, or empty. Ready receives the ready record once the viewer is verified and published.
type ServeCommand struct {
	State   string
	Root    string
	Owner   int
	Initial string
	Input   io.ReadCloser
	Ready   func(ready registry.Ready) error
}

// RunCommand is a serve command with a canonical root and a selected workspace-relative file.
type RunCommand struct {
	State    string
	Root     string
	Owner    int
	Selected string
	Input    io.ReadCloser
	Ready    func(ready registry.Ready) error
}

// Serve resolves the workspace root and the initial file, falling back to README.md, and runs the viewer.
func (s *Sessions) Serve(ctx context.Context, command ServeCommand) error {
	canonical, err := s.deps.Paths.EvalSymlinks(command.Root)
	if err != nil {
		return fmt.Errorf("workspace: %w", err)
	}
	info, err := s.deps.Paths.Stat(canonical)
	if err != nil {
		return err
	}
	if !info.IsDir() {
		return ErrRootNotDirectory
	}
	selected, err := s.initialFile(canonical, command.Initial)
	if err != nil {
		return err
	}
	return s.Run(ctx, RunCommand{
		State: command.State, Root: canonical, Owner: command.Owner, Selected: selected, Input: command.Input,
		Ready: command.Ready,
	})
}

// initialFile returns the workspace-relative file to open first: the initial file when it is a regular file in
// the workspace, else README.md when there is one, else "".
func (s *Sessions) initialFile(canonical, initial string) (string, error) {
	if initial != "" {
		if !filepath.IsAbs(initial) {
			return "", ErrInitialRelative
		}
		// The workspace root is canonical, so the initial file is resolved the same way before the containment
		// check. An unresolved path through a symbolic link, such as a macOS /var temp path, would otherwise look
		// like it escapes the root and the file would be dropped.
		if resolved, err := s.deps.Paths.EvalSymlinks(initial); err == nil {
			selected, err := s.containedFile(canonical, resolved)
			if err != nil || selected != "" {
				return selected, err
			}
		}
	}
	if _, info, err := ResolvePath(s.deps.Paths, canonical, readmeName); err == nil && info.Mode().IsRegular() {
		return readmeName, nil
	}
	return "", nil
}

// containedFile returns the workspace-relative name of a resolved file when it is a regular file in the workspace.
func (s *Sessions) containedFile(canonical, resolved string) (string, error) {
	rel, err := s.deps.Paths.Rel(canonical, resolved)
	if err != nil {
		return "", err
	}
	if _, info, err := ResolvePath(s.deps.Paths, canonical, rel); err == nil && info.Mode().IsRegular() {
		return filepath.ToSlash(rel), nil
	}
	return "", nil
}

// Run serves the workspace until the owner writes "stop", closes its pipe, or exits, or a signal arrives. The
// viewer's identity is verified over its own socket before it is published, so a registry reader never finds a
// viewer whose accept loop has not started.
func (s *Sessions) Run(ctx context.Context, command RunCommand) error {
	input, err := s.deps.OwnerPipe(command.Input)
	if err != nil {
		return err
	}
	defer s.cleanupInput(input)
	if aliveErr := s.deps.Processes.Alive(command.Owner); aliveErr != nil {
		return fmt.Errorf("owner process is unavailable: %w", aliveErr)
	}
	endpoint, err := s.deps.Listen()
	if err != nil {
		return err
	}
	defer s.report("listener close", endpoint.Close)
	record, err := registry.New(s.deps.Entropy, registry.Params{
		Root: command.Root, Port: endpoint.Port, Owner: command.Owner, Initial: command.Selected,
		PID: s.deps.Processes.Self(), Started: s.deps.Clock.Now(),
	})
	if err != nil {
		return err
	}
	ctx, cancel := s.deps.Processes.NotifyContext(ctx)
	defer cancel()
	files, err := s.deps.Workspaces(command.Root)
	if err != nil {
		return fmt.Errorf("open workspace: %w", err)
	}
	defer s.report("workspace close", files.Close)
	browser := NewBrowser(command.Root, files, BrowseDeps{
		Paths: s.deps.Paths, Render: s.deps.Render, Clock: s.deps.Clock, Diag: s.deps.Diag,
	})
	watcher := NewWatcher(browser, WatchDeps{Subscribe: s.deps.Subscribe, Clock: s.deps.Clock, Diag: s.deps.Diag})
	server := endpoint.Bind(Session{Record: record, Browser: browser, Watcher: watcher, Stop: cancel})
	return s.serve(ctx, cancel, server, input, command, record)
}

// serve runs the server and the owner watchers, publishes the verified viewer, and waits for the session to end.
func (s *Sessions) serve(
	ctx context.Context, cancel context.CancelFunc, server *Server, input io.ReadCloser, command RunCommand,
	record registry.Record,
) error {
	var workers sync.WaitGroup
	workers.Add(workerCount)
	serverError := make(chan error, 1)
	go func() {
		defer workers.Done()
		if err := server.Serve(); err != nil {
			serverError <- err
			cancel()
		}
	}()
	go func() {
		defer workers.Done()
		s.readOwner(ctx, input, cancel)
	}()
	go func() {
		defer workers.Done()
		s.pollOwner(ctx, command.Owner, cancel)
	}()
	published, startupErr := s.publish(ctx, command, record)
	if published {
		defer s.report("registry cleanup", func() error { return s.deps.Registry.Remove(command.State, record.Instance) })
	}
	if startupErr != nil {
		cancel()
	}
	<-ctx.Done()
	s.report("owner input close", input.Close)
	// Closing active connections cancels live streams and releases their watches.
	s.report("server close", server.Close)
	workers.Wait()
	if startupErr != nil {
		return startupErr
	}
	select {
	case err := <-serverError:
		return err
	default:
		return nil
	}
}

// publish verifies the viewer over its own socket, publishes its record, and hands the ready record to the
// command. It reports whether the record was published, so the caller removes it when the session ends.
func (s *Sessions) publish(ctx context.Context, command RunCommand, record registry.Record) (bool, error) {
	if err := s.deps.Registry.Probe(ctx, record); err != nil {
		return false, err
	}
	if err := s.deps.Registry.Publish(command.State, record); err != nil {
		return false, err
	}
	return true, command.Ready(record.Ready)
}

// cleanupInput closes the owner input once more as the session ends; an input already closed is expected.
func (s *Sessions) cleanupInput(input io.Closer) {
	if err := input.Close(); err != nil && !errors.Is(err, fs.ErrClosed) {
		s.deps.Diag.Report("owner input cleanup", err)
	}
}

// report runs a cleanup step and reports its failure under label.
func (s *Sessions) report(label string, step func() error) {
	if err := step(); err != nil {
		s.deps.Diag.Report(label, err)
	}
}

// readOwner cancels the session when the owner writes "stop" or its pipe ends.
func (s *Sessions) readOwner(ctx context.Context, input io.Reader, cancel context.CancelFunc) {
	scanner := bufio.NewScanner(input)
	for scanner.Scan() {
		if strings.TrimSpace(scanner.Text()) == stopCommand {
			cancel()
			return
		}
	}
	if err := scanner.Err(); err != nil && ctx.Err() == nil {
		s.deps.Diag.Report("owner input", err)
	}
	cancel()
}

// pollOwner cancels the session once the owner process has ended.
func (s *Sessions) pollOwner(ctx context.Context, owner int, cancel context.CancelFunc) {
	ticker := s.deps.Clock.NewTicker(ownerPoll)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if Gone(s.deps.Processes.Alive(owner)) {
				cancel()
				return
			}
		}
	}
}
