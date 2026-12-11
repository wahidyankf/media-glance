package wiring_test

import (
	"context"
	"fmt"
	"github.com/wahidyankf/media-glance/internal/domain/search"
	"io/fs"
	"path"
	"slices"
	"testing"
	"testing/fstest"
	"time"
)

// behaviourFinderFiles builds regular files, each with its parent folders.
func behaviourFinderFiles(names ...string) map[string]*fstest.MapFile {
	files := map[string]*fstest.MapFile{}
	for _, name := range names {
		for dir := path.Dir(name); dir != "."; dir = path.Dir(dir) {
			files[dir] = &fstest.MapFile{Mode: fs.ModeDir | 0700}
		}
		files[name] = &fstest.MapFile{Data: []byte(name)}
	}
	return files
}

func behaviourFinderViewer(t *testing.T, h *testHost, files map[string]*fstest.MapFile) *viewer {
	t.Helper()
	v := unitViewer(t, h)
	workspace, ok := v.files.(*memoryWorkspace)
	if !ok {
		t.Fatal("viewer workspace has unexpected type")
	}
	for name, file := range files {
		workspace.files[name] = file
	}
	return v
}

func behaviourFinderPaths(entries []search.Entry) []string {
	paths := make([]string, 0, len(entries))
	for _, entry := range entries {
		paths = append(paths, entry.Path)
	}
	return paths
}

// @scenario specs/behaviours/file-finder.feature: A query matches file names and relative paths in any letter case
func TestBehaviourFinderMatchesNamesAndPathsInAnyLetterCase(t *testing.T) {
	h := newTestHost(t)
	for query, want := range map[string]string{"PLAN": "Plan.md", "DOCS/GUIDE": "docs/Guide.md"} {
		v := behaviourFinderViewer(t, h, behaviourFinderFiles("Plan.md", "docs/Guide.md"))
		entries, incomplete := v.searchWorkspace(context.Background(), query, search.DefaultLimits(), h.Now)
		if incomplete || !slices.Equal(behaviourFinderPaths(entries), []string{want}) {
			t.Fatalf("query %q: paths=%v incomplete=%t, want only %q", query, behaviourFinderPaths(entries), incomplete, want)
		}
	}
}

// @scenario specs/behaviours/file-finder.feature: Results rank by exact name, prefix, contains, path contains, then letters
func TestBehaviourFinderRanksExactPrefixContainsPathThenLetters(t *testing.T) {
	h := newTestHost(t)
	v := behaviourFinderViewer(t, h, behaviourFinderFiles("notes", "notes-draft.md", "my-notes.md", "archive/notes/readme.md", "n-o-t-e-s-list.txt"))
	entries, incomplete := v.searchWorkspace(context.Background(), "notes", search.DefaultLimits(), h.Now)
	want := []string{"notes", "notes-draft.md", "my-notes.md", "archive/notes/readme.md", "n-o-t-e-s-list.txt"}
	if incomplete || !slices.Equal(behaviourFinderPaths(entries), want) {
		t.Fatalf("paths=%v incomplete=%t, want %v", behaviourFinderPaths(entries), incomplete, want)
	}
}

// @scenario specs/behaviours/file-finder.feature: Equal ranks are ordered by the tie breakers in turn
func TestBehaviourFinderOrdersEqualRanksByTieBreakers(t *testing.T) {
	h := newTestHost(t)
	for _, pair := range [][2]string{
		{"a-bq.txt", "a-x-b.txt"},
		{"xab.txt", "yyab.txt"},
		{"ab.txt", "dir/ab.txt"},
		{"ab-a.txt", "ab-b.txt"},
	} {
		v := behaviourFinderViewer(t, h, behaviourFinderFiles(pair[1], pair[0]))
		entries, incomplete := v.searchWorkspace(context.Background(), "ab", search.DefaultLimits(), h.Now)
		got := behaviourFinderPaths(entries)
		first, second := slices.Index(got, pair[0]), slices.Index(got, pair[1])
		if incomplete || first < 0 || second < 0 || first > second {
			t.Fatalf("%s before %s: paths=%v incomplete=%t", pair[0], pair[1], got, incomplete)
		}
	}
}

// @scenario specs/behaviours/file-finder.feature: Files in a collapsed folder are found
func TestBehaviourFinderSearchesFoldersThatAreNotExpanded(t *testing.T) {
	h := newTestHost(t)
	v := behaviourFinderViewer(t, h, behaviourFinderFiles("archive/deep-notes.md"))
	entries, incomplete := v.searchWorkspace(context.Background(), "deep-notes", search.DefaultLimits(), h.Now)
	if incomplete || !slices.Equal(behaviourFinderPaths(entries), []string{"archive/deep-notes.md"}) {
		t.Fatalf("paths=%v incomplete=%t", behaviourFinderPaths(entries), incomplete)
	}
}

// @scenario specs/behaviours/file-finder.feature: Files inside an excluded folder are not found
func TestBehaviourFinderSkipsExcludedFolders(t *testing.T) {
	h := newTestHost(t)
	for _, folder := range []string{".git", "node_modules", ".cache", "worktrees"} {
		v := behaviourFinderViewer(t, h, behaviourFinderFiles(folder+"/secret-plan.md"))
		entries, incomplete := v.searchWorkspace(context.Background(), "secret-plan", search.DefaultLimits(), h.Now)
		if incomplete || len(entries) != 0 {
			t.Fatalf("%s: paths=%v incomplete=%t, want none", folder, behaviourFinderPaths(entries), incomplete)
		}
	}
}

// @scenario specs/behaviours/file-finder.feature: A search that reaches a scan limit says the results may be incomplete
func TestBehaviourFinderReportsIncompleteWhenAScanLimitIsReached(t *testing.T) {
	h := newTestHost(t)
	t.Run("more than 50,000 entries", func(t *testing.T) {
		files := map[string]*fstest.MapFile{"bulk": {Mode: fs.ModeDir | 0700}}
		for index := 0; index <= search.MaxEntries; index++ {
			files[fmt.Sprintf("bulk/entry-%05d.txt", index)] = &fstest.MapFile{Data: []byte("x")}
		}
		v := behaviourFinderViewer(t, h, files)
		entries, incomplete := v.searchWorkspace(context.Background(), "report", search.DefaultLimits(), h.Now)
		if !incomplete || len(entries) != 0 {
			t.Fatalf("paths=%v incomplete=%t, want an incomplete empty result", behaviourFinderPaths(entries), incomplete)
		}
	})
	t.Run("nested more than 64 levels", func(t *testing.T) {
		name := "deep"
		for level := 0; level <= search.MaxDepth+1; level++ {
			name += fmt.Sprintf("/level-%02d", level)
		}
		v := behaviourFinderViewer(t, h, behaviourFinderFiles(name+"/report.md"))
		entries, incomplete := v.searchWorkspace(context.Background(), "report", search.DefaultLimits(), h.Now)
		if !incomplete || len(entries) != 0 {
			t.Fatalf("paths=%v incomplete=%t, want an incomplete empty result", behaviourFinderPaths(entries), incomplete)
		}
	})
	t.Run("longer than 2 seconds", func(t *testing.T) {
		v := behaviourFinderViewer(t, h, behaviourFinderFiles("report.md"))
		base := time.Unix(0, 0)
		calls := 0
		now := func() time.Time {
			calls++
			if calls == 1 {
				return base
			}
			return base.Add(search.TimeLimit)
		}
		entries, incomplete := v.searchWorkspace(context.Background(), "report", search.DefaultLimits(), now)
		if !incomplete || len(entries) != 0 {
			t.Fatalf("paths=%v incomplete=%t, want an incomplete empty result", behaviourFinderPaths(entries), incomplete)
		}
	})
}

// @scenario specs/behaviours/file-finder.feature: A search that reaches a scan limit says the results may be incomplete
func TestBehaviourFinderScanStopsWhenTwoSecondsHavePassed(t *testing.T) {
	h := newTestHost(t)
	v := behaviourFinderViewer(t, h, behaviourFinderFiles("report-1.md", "report-2.md", "report-3.md"))
	still := func() time.Time { return time.Unix(0, 0) }
	entries, incomplete := v.searchWorkspace(context.Background(), "report", search.DefaultLimits(), still)
	if incomplete || len(entries) != 3 {
		t.Fatalf("paths=%v incomplete=%t, want all three matches", behaviourFinderPaths(entries), incomplete)
	}
	// Each clock read moves one second on, so the scan passes the 2 second limit mid-way.
	base := time.Unix(0, 0)
	reads := 0
	slow := func() time.Time {
		reads++
		return base.Add(time.Duration(reads-1) * time.Second)
	}
	entries, incomplete = v.searchWorkspace(context.Background(), "report", search.DefaultLimits(), slow)
	if !incomplete || len(entries) != 0 {
		t.Fatalf("paths=%v incomplete=%t after %d clock reads, want an incomplete empty result", behaviourFinderPaths(entries), incomplete, reads)
	}
}
