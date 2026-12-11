package application

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"path/filepath"
	"time"

	"github.com/wahidyankf/media-glance/internal/domain/search"
	"github.com/wahidyankf/media-glance/internal/domain/workspace"
)

type searchDirectory struct {
	canonical string
	display   string
	depth     int
}

// Scan walks the workspace depth first within limits and returns the best matches for query, and whether a limit,
// a failure, or cancellation left the walk incomplete. Excluded folders are skipped and each folder is visited once.
func (b *Browser) Scan(ctx context.Context, query string, limits search.Limits) ([]search.Entry, bool) {
	if query == "" {
		return []search.Entry{}, false
	}
	if !limits.Valid() {
		return []search.Entry{}, true
	}
	walk := &scan{
		browser: b, cancelled: ctx.Err, limits: limits, started: b.deps.Clock.Now(), query: search.Fold(query),
		stack:   []searchDirectory{{canonical: b.root, depth: 0}},
		visited: map[string]bool{filepath.Clean(b.root): true},
		results: []search.Ranked{},
	}
	for len(walk.stack) > 0 && !walk.stop {
		if walk.expired() {
			walk.incomplete = true
			break
		}
		walk.next()
	}
	return search.Entries(walk.results), walk.incomplete
}

// scan is the state of one bounded workspace walk.
type scan struct {
	browser        *Browser
	cancelled      func() error
	limits         search.Limits
	started        time.Time
	query          string
	stack          []searchDirectory
	visited        map[string]bool
	visitedEntries int
	results        []search.Ranked
	incomplete     bool
	stop           bool
}

// expired reports whether the walk was cancelled or ran out of time.
func (s *scan) expired() bool {
	return s.cancelled() != nil || s.browser.deps.Clock.Now().Sub(s.started) >= s.limits.Time
}

// next reads the folder on top of the stack.
func (s *scan) next() {
	last := len(s.stack) - 1
	directory := s.stack[last]
	s.stack = s.stack[:last]
	stream, err := s.browser.openDirectory(directory.canonical)
	if err != nil {
		s.incomplete = true
		return
	}
	s.readFolder(stream, directory)
	if err := stream.Close(); err != nil {
		s.incomplete = true
	}
}

// readFolder reads one folder in batches until it ends, fails, or a limit stops the walk.
func (s *scan) readFolder(stream fs.ReadDirFile, directory searchDirectory) {
	for {
		if s.expired() {
			s.incomplete = true
			s.stop = true
			return
		}
		entries, readErr := stream.ReadDir(min(s.limits.Batch, s.limits.Entries-s.visitedEntries))
		if readErr != nil && !errors.Is(readErr, io.EOF) {
			s.incomplete = true
		}
		s.visitBatch(directory, entries)
		if readErr != nil {
			return
		}
		if len(entries) == 0 {
			s.incomplete = true
			return
		}
		if s.visitedEntries >= s.limits.Entries {
			s.probeRest(stream)
			return
		}
	}
}

// visitBatch visits each entry of a batch until the walk is cancelled or runs out of time.
func (s *scan) visitBatch(directory searchDirectory, entries []fs.DirEntry) {
	for _, entry := range entries {
		if s.expired() {
			s.incomplete = true
			s.stop = true
			return
		}
		s.visit(directory, entry)
	}
}

// probeRest ends the walk at the entry limit, and marks it incomplete when anything was left unread.
func (s *scan) probeRest(stream fs.ReadDirFile) {
	remaining, probeErr := stream.ReadDir(1)
	if len(remaining) > 0 || (probeErr != nil && !errors.Is(probeErr, io.EOF)) || len(s.stack) > 0 {
		s.incomplete = true
	}
	s.stop = true
}

// visit ranks a regular file against the query, or queues a folder for the walk.
func (s *scan) visit(directory searchDirectory, entry fs.DirEntry) {
	s.visitedEntries++
	if workspace.Excluded(entry.Name()) {
		return
	}
	relative := filepath.ToSlash(filepath.Join(directory.display, entry.Name()))
	canonical, info, err := s.browser.resolve(relative)
	if err != nil {
		return
	}
	if info.IsDir() {
		s.push(directory, canonical, relative)
		return
	}
	if !info.Mode().IsRegular() {
		return
	}
	if ranked, ok := search.Rank(entry.Name(), relative, s.query); ok {
		var dropped bool
		s.results, dropped = search.Retain(s.results, ranked, s.limits.Results)
		s.incomplete = s.incomplete || dropped
	}
}

// push queues a folder below directory unless it is too deep or already visited.
func (s *scan) push(directory searchDirectory, canonical, relative string) {
	if directory.depth >= s.limits.Depth {
		s.incomplete = true
		return
	}
	canonical = filepath.Clean(canonical)
	if s.visited[canonical] {
		return
	}
	s.visited[canonical] = true
	s.stack = append(s.stack, searchDirectory{canonical: canonical, display: relative, depth: directory.depth + 1})
}
