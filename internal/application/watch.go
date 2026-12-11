package application

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"path/filepath"
	"slices"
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
		if slices.ContainsFunc(filepath.SplitList(selected), filepath.IsAbs) {
			return WatchRequest{}, failure(KindInvalid, textInvalidSelected, nil)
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
	target := filepath.Join(w.browser.root, name)
	for range maxLinkDepth {
		canonical, next, done := w.followParent(target)
		if done {
			return canonical
		}
		target = next
	}
	return ""
}

// followParent resolves the folder that holds target. When target is a link, it returns the link's target to
// follow next; otherwise it is done and returns the folder, or "" when the target escapes or cannot be followed.
func (w *Watcher) followParent(target string) (string, string, bool) {
	paths, root := w.browser.deps.Paths, w.browser.root
	canonical, missingParent, ok := w.survivingParent(filepath.Dir(target))
	if !ok {
		return "", "", true
	}
	rel, err := paths.Rel(root, canonical)
	if err != nil || workspace.Escapes(rel) {
		return "", "", true
	}
	if missingParent {
		return canonical, "", true
	}
	return w.followLink(canonical, filepath.Join(canonical, filepath.Base(target)))
}

// survivingParent resolves parent, or its nearest ancestor that still exists, and reports whether parent itself
// was missing. It reports false when no ancestor resolves.
func (w *Watcher) survivingParent(parent string) (string, bool, bool) {
	paths := w.browser.deps.Paths
	canonical, err := paths.EvalSymlinks(parent)
	if err == nil {
		return canonical, false, true
	}
	for parent != filepath.Dir(parent) {
		parent = filepath.Dir(parent)
		if canonical, err = paths.EvalSymlinks(parent); err == nil {
			return canonical, true, true
		}
	}
	return "", true, false
}

// followLink returns the folder canonical when target is missing or not a link, or the link's target to follow.
func (w *Watcher) followLink(canonical, target string) (string, string, bool) {
	paths := w.browser.deps.Paths
	info, err := paths.Lstat(target)
	if errors.Is(err, fs.ErrNotExist) {
		return canonical, "", true
	}
	if err != nil {
		return "", "", true
	}
	if info.Mode()&fs.ModeSymlink == 0 {
		return canonical, "", true
	}
	link, err := paths.Readlink(target)
	if err != nil {
		return "", "", true
	}
	if filepath.IsAbs(link) {
		return "", filepath.Clean(link), false
	}
	return "", filepath.Clean(filepath.Join(canonical, link)), false
}

// WatchPaths returns the canonical folders a request watches: the root, each shown folder and its ancestors, and
// the folders holding the selected file and the assets it references, sorted and bounded by MaxWatchPaths.
func (w *Watcher) WatchPaths(dirs []string, selected string) []string {
	set := &watchSet{watcher: w, folders: map[string]bool{w.browser.root: true}}
	for _, dir := range dirs {
		if _, info, err := w.browser.resolve(dir); err == nil && info.IsDir() {
			set.addFolder(dir)
		}
	}
	if selected != "" {
		set.addFileParents(selected)
		for _, asset := range w.assets(selected) {
			set.addFileParents(asset)
		}
	}
	return set.sorted()
}

// assets returns the workspace assets the selected Markdown file references, or nothing when it cannot be read.
func (w *Watcher) assets(selected string) []string {
	browser := w.browser
	path, info, err := browser.resolve(selected)
	if err != nil || !info.Mode().IsRegular() || info.Size() > preview.PreviewLimit {
		return nil
	}
	source, err := browser.readContent(path)
	if err != nil {
		return nil
	}
	_, assets, err := browser.deps.Render.Markdown(source, selected)
	if err != nil {
		return nil
	}
	return assets
}

// watchSet collects the canonical folders one request watches.
type watchSet struct {
	watcher *Watcher
	folders map[string]bool
}

// addFolder adds a workspace folder and each of its ancestors up to the root.
func (s *watchSet) addFolder(name string) {
	browser := s.watcher.browser
	candidate := filepath.Join(browser.root, name)
	for {
		rel, err := browser.deps.Paths.Rel(browser.root, candidate)
		if err != nil {
			return
		}
		canonical, info, err := browser.resolve(rel)
		if err == nil && info.IsDir() {
			s.folders[canonical] = true
		}
		if candidate == browser.root {
			return
		}
		parent := filepath.Dir(candidate)
		if parent == candidate {
			return
		}
		candidate = parent
	}
}

// addFileParents adds the folder that names a file and the canonical folder that holds its target.
func (s *watchSet) addFileParents(name string) {
	browser := s.watcher.browser
	s.addFolder(filepath.Dir(name))
	if canonical := s.watcher.CanonicalFileParent(name); canonical != "" {
		if rel, err := browser.deps.Paths.Rel(browser.root, canonical); err == nil {
			s.addFolder(rel)
		}
	}
}

// sorted returns the folders in order, at most MaxWatchPaths of them.
func (s *watchSet) sorted() []string {
	result := make([]string, 0, len(s.folders))
	for dir := range s.folders {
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
	loop := &streamLoop{stream: s, emit: emit, timer: clock.NewTimer(time.Hour)}
	loop.timer.Disarm()
	defer loop.timer.Stop()
	loop.alive = clock.NewTicker(keepalive)
	defer loop.alive.Stop()
	for loop.next(ctx) {
	}
}

// streamLoop is the state of one running stream: its debounce timer, keepalive ticker, and change count.
type streamLoop struct {
	stream  *Stream
	emit    func(Signal) error
	timer   *Timer
	alive   *Ticker
	pending <-chan time.Time
	version int
}

// next waits for one event and handles it. It reports whether the stream goes on.
func (l *streamLoop) next(ctx context.Context) bool {
	select {
	case <-ctx.Done():
		return false
	case _, ok := <-l.stream.current.Events:
		return ok && l.debounce()
	case err, ok := <-l.stream.current.Errors:
		if ok {
			l.stream.fail(l.emit, err)
		}
		return false
	case <-l.pending:
		return l.change()
	case <-l.alive.C:
		return l.emit(Signal{Kind: SignalAlive, Version: 0}) == nil
	}
}

// debounce restarts the quiet period after an event, draining a timer that already fired.
func (l *streamLoop) debounce() bool {
	if !l.timer.Stop() && l.pending != nil {
		select {
		case <-l.timer.C:
		default:
		}
	}
	l.timer.Reset(debounceDelay)
	l.pending = l.timer.C
	return true
}

// change reconciles the watched folders after a quiet period and sends a change signal.
func (l *streamLoop) change() bool {
	l.pending = nil
	if err := l.stream.reconcile(); err != nil {
		l.stream.fail(l.emit, err)
		return false
	}
	l.version++
	return l.emit(Signal{Kind: SignalChange, Version: l.version}) == nil
}

func (s *Stream) fail(emit func(Signal) error, err error) {
	s.watcher.deps.Diag.Report("watch events", err)
	if writeErr := emit(Signal{Kind: SignalFailure, Version: 0}); writeErr != nil {
		s.watcher.deps.Diag.Report("watch error response", writeErr)
	}
}

// reconcile subscribes to the wanted folders again when their set or identities changed. On kqueue a renamed folder
// can leave implicit child watches on its old inode, so the whole subscription is replaced. The replacement is
// subscribed before the old one closes to cover changes during the handover.
func (s *Stream) reconcile() error {
	wanted, err := s.wanted()
	if err != nil {
		return err
	}
	if !s.changed(wanted) {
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

// wanted returns the identity of each folder the request watches; a folder that no longer exists is left out.
func (s *Stream) wanted() (map[string]fs.FileInfo, error) {
	paths := s.watcher.browser.deps.Paths
	wanted := map[string]fs.FileInfo{}
	for _, dir := range s.watcher.WatchPaths(s.request.Dirs, s.request.Selected) {
		info, err := paths.Stat(dir)
		if errors.Is(err, fs.ErrNotExist) {
			continue
		}
		if err != nil {
			return nil, fmt.Errorf("stat watch directory: %w", err)
		}
		wanted[dir] = info
	}
	return wanted, nil
}

// changed reports whether the wanted folders differ from the subscribed ones in set or identity.
func (s *Stream) changed(wanted map[string]fs.FileInfo) bool {
	paths := s.watcher.browser.deps.Paths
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
	return changed
}
