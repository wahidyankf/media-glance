package httpapi

import (
	"github.com/wahidyankf/media-glance/internal/application"
	"github.com/wahidyankf/media-glance/internal/domain/search"
	"github.com/wahidyankf/media-glance/internal/domain/workspace"
)

// TreeEntry is one entry of a folder listing.
type TreeEntry struct {
	Name string `json:"name"`
	Path string `json:"path"`
	Kind string `json:"kind"`
	Size int64  `json:"size,omitempty"`
}

// TreeResult is the answer of the tree route.
type TreeResult struct {
	Path    string      `json:"path"`
	Entries []TreeEntry `json:"entries"`
}

// FileResult is the answer of the file route.
type FileResult struct {
	Path string `json:"path"`
	Name string `json:"name"`
	Kind string `json:"kind"`
	Size int64  `json:"size"`
	URL  string `json:"url"`
	HTML string `json:"html,omitempty"`
	Text string `json:"text,omitempty"`
}

// SearchEntry is one finder match.
type SearchEntry struct {
	Name string `json:"name"`
	Path string `json:"path"`
}

// SearchResult is the answer of the search route.
type SearchResult struct {
	Entries    []SearchEntry `json:"entries"`
	Incomplete bool          `json:"incomplete"`
}

// stopResult is the answer of the stop route.
type stopResult struct {
	Instance string `json:"instance"`
}

func treeResult(tree application.Tree) TreeResult {
	entries := make([]TreeEntry, len(tree.Entries))
	for i, entry := range tree.Entries {
		entries[i] = treeEntry(entry)
	}
	return TreeResult{Path: tree.Path, Entries: entries}
}

func treeEntry(entry workspace.Entry) TreeEntry {
	return TreeEntry{Name: entry.Name, Path: entry.Path, Kind: entry.Kind, Size: entry.Size}
}

func searchResult(found application.SearchResult) SearchResult {
	entries := make([]SearchEntry, len(found.Entries))
	for i, entry := range found.Entries {
		entries[i] = searchEntry(entry)
	}
	return SearchResult{Entries: entries, Incomplete: found.Incomplete}
}

func searchEntry(entry search.Entry) SearchEntry {
	return SearchEntry{Name: entry.Name, Path: entry.Path}
}

func fileResult(view application.FileView) FileResult {
	return FileResult{
		Path: view.Path, Name: view.Name, Kind: view.Kind, Size: view.Size, URL: view.URL, HTML: view.HTML, Text: view.Text,
	}
}
