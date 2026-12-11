package main

import (
	"context"
	"github.com/wahidyankf/media-glance/internal/domain/search"
	"github.com/wahidyankf/media-glance/internal/domain/workspace"
	"io"
	"net/http"
	"path/filepath"
	"time"
	"unicode/utf8"
)

type searchDirectory struct {
	canonical string
	display   string
	depth     int
}

func (v *viewer) search(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query().Get("q")
	if utf8.RuneCountInString(query) > search.MaxQueryRunes {
		http.Error(w, "query is too long", http.StatusBadRequest)
		return
	}
	entries := []search.Entry{}
	incomplete := false
	if query != "" {
		entries, incomplete = v.searchWorkspace(r.Context(), query, search.DefaultLimits(), host.now)
	}
	result := make([]searchEntry, len(entries))
	for i, entry := range entries {
		result[i] = searchEntry(entry)
	}
	writeJSON(w, struct {
		Entries    []searchEntry `json:"entries"`
		Incomplete bool          `json:"incomplete"`
	}{result, incomplete})
}

type searchEntry struct {
	Name string `json:"name"`
	Path string `json:"path"`
}

func (v *viewer) searchWorkspace(ctx context.Context, query string, limits search.Limits, now func() time.Time) ([]search.Entry, bool) {
	results := []search.Ranked{}
	if query == "" {
		return []search.Entry{}, false
	}
	if !limits.Valid() {
		return []search.Entry{}, true
	}
	started := now()
	queryFolded := search.Fold(query)
	stack := []searchDirectory{{canonical: v.root, depth: 0}}
	visited := map[string]bool{filepath.Clean(v.root): true}
	visitedEntries := 0
	incomplete := false
	stop := false

	for len(stack) > 0 && !stop {
		if ctx.Err() != nil || now().Sub(started) >= limits.Time {
			incomplete = true
			break
		}
		last := len(stack) - 1
		directory := stack[last]
		stack = stack[:last]
		stream, err := v.openDirectory(directory.canonical)
		if err != nil {
			incomplete = true
			continue
		}

		for {
			if ctx.Err() != nil || now().Sub(started) >= limits.Time {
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
				if ctx.Err() != nil || now().Sub(started) >= limits.Time {
					incomplete = true
					stop = true
					break
				}
				visitedEntries++
				if workspace.Excluded(entry.Name()) {
					continue
				}
				relative := filepath.ToSlash(filepath.Join(directory.display, entry.Name()))
				canonical, info, resolveErr := v.resolve(relative)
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
