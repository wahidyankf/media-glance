package application

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"path/filepath"
	"sort"
	"time"

	"github.com/wahidyankf/media-glance/internal/domain/preview"
	"github.com/wahidyankf/media-glance/internal/domain/workspace"
)

// MaxWatchPaths bounds the folders one stream watches.
const MaxWatchPaths = 256

const (
	maxLinkDepth  = 40
	debounceDelay = 200 * time.Millisecond
	keepalive     = 15 * time.Second
)

// The public texts of watch failures.
const (
	textInvalidDirectories = "invalid watch directories"
	textInvalidSelected    = "invalid selected path"
	textWatcherUnavailable = "watcher unavailable"
)

// SignalKind names what a watch stream tells its client.
type SignalKind int

// The signals of a watch stream.
const (
	// SignalChange reports that a watched folder changed; Version counts the changes.
	SignalChange SignalKind = iota + 1
	// SignalAlive keeps an idle stream open.
	SignalAlive
	// SignalFailure reports that the watcher failed; the stream ends after it.
	SignalFailure
)

// Signal is one message of a watch stream.
type Signal struct {
	Kind    SignalKind
	Version int
}

// WatchRequest names the folders a client shows and the file it has selected.
type WatchRequest struct {
	Dirs     []string
	Selected string
}

// ErrInvalidDirectories is the failure of a malformed list of watch folders.
func ErrInvalidDirectories() error { return failure(KindInvalid, textInvalidDirectories, nil) }

// NewWatchRequest checks a client's watch request: at most MaxWatchPaths folders and a relative selected file.
func NewWatchRequest(dirs []string, selected string) (WatchRequest, error) {
	if len(dirs) > MaxWatchPaths {
		return WatchRequest{}, ErrInvalidDirectories()
	}
	if selected != "" {
		for _, part := range filepath.SplitList(selected) {
			if filepath.IsAbs(part) {
				return WatchRequest{}, failure(KindInvalid, textInvalidSelected, nil)
			}
		}
	}
	return WatchRequest{Dirs: dirs, Selected: selected}, nil
}

// WatchDeps are the ports a watcher uses besides its browser.
type WatchDeps struct {
	Subscribe func() (*Subscription, error)
	Clock     Clock
	Diag      Diagnostics
}

// Watcher opens live update streams for one workspace.
type Watcher struct {
	browser *Browser
	deps    WatchDeps
}

// NewWatcher returns a watcher over a browser's workspace.
func NewWatcher(browser *Browser, deps WatchDeps) *Watcher {
	return &Watcher{browser: browser, deps: deps}
}

// Open subscribes to the folders of a request. A failure is reported on the log and returned as unavailable.
func (w *Watcher) Open(request WatchRequest) (*Stream, error) {
	stream := &Stream{watcher: w, request: request, identities: map[string]fs.FileInfo{}}
	if err := stream.reconcile(); err != nil {
		w.deps.Diag.Report("watch setup", err)
		stream.Close()
		return nil, failure(KindUnavailable, textWatcherUnavailable, err)
	}
	return stream, nil
}

// CanonicalFileParent returns the canonical folder that holds the target of a workspace file, following links, or
// "" when the target leaves the workspace or cannot be followed. While a target folder is renamed, the nearest
// surviving ancestor is returned so it stays watched.
func (w *Watcher) CanonicalFileParent(name string) string {
	paths, root := w.browser.deps.Paths, w.browser.root
	target := filepath.Join(root, name)
	for range maxLinkDepth {
		parent := filepath.Dir(target)
		canonical, err := paths.EvalSymlinks(parent)
		missingParent := err != nil
		if err != nil {
			for parent != filepath.Dir(parent) {
				parent = filepath.Dir(parent)
				canonical, err = paths.EvalSymlinks(parent)
				if err == nil {
					break
				}
			}
			if err != nil {
				return ""
			}
		}
		rel, err := paths.Rel(root, canonical)
		if err != nil || workspace.Escapes(rel) {
			return ""
		}
		if missingParent {
			return canonical
		}
		target = filepath.Join(canonical, filepath.Base(target))
		info, err := paths.Lstat(target)
		if errors.Is(err, fs.ErrNotExist) {
			return canonical
		}
		if err != nil {
			return ""
		}
		if info.Mode()&fs.ModeSymlink == 0 {
			return canonical
		}
		link, err := paths.Readlink(target)
		if err != nil {
			return ""
		}
		if filepath.IsAbs(link) {
			target = filepath.Clean(link)
		} else {
			target = filepath.Clean(filepath.Join(canonical, link))
		}
	}
	return ""
}

// WatchPaths returns the canonical folders a request watches: the root, each shown folder and its ancestors, and
// the folders holding the selected file and the assets it references, sorted and bounded by MaxWatchPaths.
func (w *Watcher) WatchPaths(dirs []string, selected string) []string {
	b := w.browser
	set := map[string]bool{b.root: true}
	add := func(name string) {
		candidate := filepath.Join(b.root, name)
		for {
			rel, err := b.deps.Paths.Rel(b.root, candidate)
			if err != nil {
				return
			}
			canonical, info, err := b.resolve(rel)
			if err == nil && info.IsDir() {
				set[canonical] = true
			}
			if candidate == b.root {
				return
			}
			parent := filepath.Dir(candidate)
			if parent == candidate {
				return
			}
			candidate = parent
		}
	}
	addFileParents := func(name string) {
		add(filepath.Dir(name))
		if canonical := w.CanonicalFileParent(name); canonical != "" {
			if rel, err := b.deps.Paths.Rel(b.root, canonical); err == nil {
				add(rel)
			}
		}
	}
	for _, dir := range dirs {
		if _, info, err := b.resolve(dir); err == nil && info.IsDir() {
			add(dir)
		}
	}
	if selected != "" {
		addFileParents(selected)
		if path, info, err := b.resolve(selected); err == nil && info.Mode().IsRegular() && info.Size() <= preview.PreviewLimit {
			if source, err := b.readContent(path); err == nil {
				_, assets, err := b.deps.Render.Markdown(source, selected)
				if err == nil {
					for _, asset := range assets {
						addFileParents(asset)
					}
				}
			}
		}
	}
	result := make([]string, 0, len(set))
	for dir := range set {
		result = append(result, dir)
	}
	sort.Strings(result)
	if len(result) > MaxWatchPaths {
		result = result[:MaxWatchPaths]
	}
	return result
}

// Stream is one live update stream. Its owner calls Run once and Close when the client leaves.
type Stream struct {
	watcher    *Watcher
	request    WatchRequest
	current    *Subscription
	identities map[string]fs.FileInfo
}

// Close releases the stream's subscription.
func (s *Stream) Close() {
	if s.current == nil {
		return
	}
	if err := s.current.Close(); err != nil {
		s.watcher.deps.Diag.Report("watcher close", err)
	}
	s.current = nil
}

// Run sends a change signal 200 milliseconds after the last of a burst of events, an alive signal every 15 seconds,
// and a failure signal when the watcher fails. It returns when ctx ends, the watcher ends or fails, or emit fails.
func (s *Stream) Run(ctx context.Context, emit func(Signal) error) {
	clock := s.watcher.deps.Clock
	timer := clock.NewTimer(time.Hour)
	timer.Disarm()
	defer timer.Stop()
	alive := clock.NewTicker(keepalive)
	defer alive.Stop()
	var pending <-chan time.Time
	version := 0
	for {
		select {
		case <-ctx.Done():
			return
		case _, ok := <-s.current.Events:
			if !ok {
				return
			}
			if !timer.Stop() && pending != nil {
				select {
				case <-timer.C:
				default:
				}
			}
			timer.Reset(debounceDelay)
			pending = timer.C
		case err, ok := <-s.current.Errors:
			if !ok {
				return
			}
			s.fail(emit, err)
			return
		case <-pending:
			pending = nil
			if err := s.reconcile(); err != nil {
				s.fail(emit, err)
				return
			}
			version++
			if emit(Signal{Kind: SignalChange, Version: version}) != nil {
				return
			}
		case <-alive.C:
			if emit(Signal{Kind: SignalAlive}) != nil {
				return
			}
		}
	}
}

func (s *Stream) fail(emit func(Signal) error, err error) {
	s.watcher.deps.Diag.Report("watch events", err)
	if writeErr := emit(Signal{Kind: SignalFailure}); writeErr != nil {
		s.watcher.deps.Diag.Report("watch error response", writeErr)
	}
}

// reconcile subscribes to the wanted folders again when their set or identities changed. On kqueue a renamed folder
// can leave implicit child watches on its old inode, so the whole subscription is replaced. The replacement is
// subscribed before the old one closes to cover changes during the handover.
func (s *Stream) reconcile() error {
	paths := s.watcher.browser.deps.Paths
	wanted := map[string]fs.FileInfo{}
	for _, dir := range s.watcher.WatchPaths(s.request.Dirs, s.request.Selected) {
		info, err := paths.Stat(dir)
		if err != nil {
			if errors.Is(err, fs.ErrNotExist) {
				continue
			}
			return fmt.Errorf("stat watch directory: %w", err)
		}
		wanted[dir] = info
	}
	changed := s.current == nil || len(s.identities) != len(wanted)
	for dir, info := range wanted {
		previous, ok := s.identities[dir]
		if !ok || !paths.SameFile(previous, info) {
			changed = true
		}
	}
	if s.current != nil && len(s.current.List()) != len(wanted) {
		changed = true
	}
	if !changed {
		return nil
	}
	replacement, err := s.watcher.deps.Subscribe()
	if err != nil {
		return fmt.Errorf("create watcher: %w", err)
	}
	for dir := range wanted {
		if err := replacement.Add(dir); err != nil {
			if closeErr := replacement.Close(); closeErr != nil {
				s.watcher.deps.Diag.Report("replacement watcher close", closeErr)
			}
			return fmt.Errorf("subscribe watch directory: %w", err)
		}
	}
	previous := s.current
	s.current = replacement
	s.identities = wanted
	if previous != nil {
		if err := previous.Close(); err != nil {
			return fmt.Errorf("replace watcher: %w", err)
		}
	}
	return nil
}
