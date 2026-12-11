package application

import (
	"context"
	"io"
	"path/filepath"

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
	results := []search.Ranked{}
	if query == "" {
		return []search.Entry{}, false
	}
	if !limits.Valid() {
		return []search.Entry{}, true
	}
	started := b.deps.Clock.Now()
	queryFolded := search.Fold(query)
	stack := []searchDirectory{{canonical: b.root, depth: 0}}
	visited := map[string]bool{filepath.Clean(b.root): true}
	visitedEntries := 0
	incomplete := false
	stop := false

	for len(stack) > 0 && !stop {
		if ctx.Err() != nil || b.deps.Clock.Now().Sub(started) >= limits.Time {
			incomplete = true
			break
		}
		last := len(stack) - 1
		directory := stack[last]
		stack = stack[:last]
		stream, err := b.openDirectory(directory.canonical)
		if err != nil {
			incomplete = true
			continue
		}

		for {
			if ctx.Err() != nil || b.deps.Clock.Now().Sub(started) >= limits.Time {
				incomplete = true
				stop = true
				break
			}
			remaining := limits.Entries - visitedEntries
			batchSize := min(limits.Batch, remaining)
			entries, readErr := stream.ReadDir(batchSize)
			if readErr != nil && readErr != io.EOF {
				incomplete = true
			}
			for _, entry := range entries {
				if ctx.Err() != nil || b.deps.Clock.Now().Sub(started) >= limits.Time {
					incomplete = true
					stop = true
					break
				}
				visitedEntries++
				if workspace.Excluded(entry.Name()) {
					continue
				}
				relative := filepath.ToSlash(filepath.Join(directory.display, entry.Name()))
				canonical, info, resolveErr := b.resolve(relative)
				if resolveErr != nil {
					continue
				}
				if info.IsDir() {
					if directory.depth >= limits.Depth {
						incomplete = true
						continue
					}
					canonical = filepath.Clean(canonical)
					if visited[canonical] {
						continue
					}
					visited[canonical] = true
					stack = append(stack, searchDirectory{
						canonical: canonical,
						display:   relative,
						depth:     directory.depth + 1,
					})
					continue
				}
				if !info.Mode().IsRegular() {
					continue
				}
				if ranked, ok := search.Rank(entry.Name(), relative, queryFolded); ok {
					var dropped bool
					results, dropped = search.Retain(results, ranked, limits.Results)
					incomplete = incomplete || dropped
				}
			}
			if readErr != nil {
				break
			}
			if len(entries) == 0 {
				incomplete = true
				break
			}
			if visitedEntries >= limits.Entries {
				remaining, probeErr := stream.ReadDir(1)
				if len(remaining) > 0 || (probeErr != nil && probeErr != io.EOF) || len(stack) > 0 {
					incomplete = true
				}
				stop = true
				break
			}
		}
		if err := stream.Close(); err != nil {
			incomplete = true
		}
	}

	return search.Entries(results), incomplete
}
