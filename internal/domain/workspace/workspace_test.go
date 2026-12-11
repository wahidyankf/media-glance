package workspace_test

import (
	"errors"
	"strings"
	"testing"

	"github.com/wahidyankf/media-glance/internal/domain/workspace"
)

func TestCheckNameRefusesUnsafeNames(t *testing.T) {
	t.Parallel()
	cases := map[string]error{
		"../x": workspace.ErrParentTraversal, "a/../b": workspace.ErrParentTraversal, "/abs": workspace.ErrInvalidPath,
		"bad\x00": workspace.ErrInvalidPath, "docs/a.md": nil, "": nil,
	}
	for name, want := range cases {
		if got := workspace.CheckName(name); !errors.Is(got, want) {
			t.Errorf("CheckName(%q) = %v, want %v", name, got, want)
		}
	}
}

func TestEscapesAndExcluded(t *testing.T) {
	t.Parallel()
	for rel, want := range map[string]bool{"..": true, "../x": true, "..x": false, "a": false, ".": false} {
		if got := workspace.Escapes(rel); got != want {
			t.Errorf("Escapes(%q) = %t", rel, got)
		}
	}
	for name, want := range map[string]bool{".git": true, "node_modules": true, ".cache": true, "worktrees": true, ".github": false} {
		if got := workspace.Excluded(name); got != want {
			t.Errorf("Excluded(%q) = %t", name, got)
		}
	}
}

func TestSortEntriesPutsFoldersFirstIgnoringCase(t *testing.T) {
	t.Parallel()
	entries := []workspace.Entry{
		{Name: "b.md", Kind: workspace.KindFile},
		{Name: "Z", Kind: workspace.KindDirectory},
		{Name: "A.md", Kind: workspace.KindFile},
		{Name: "a", Kind: workspace.KindDirectory},
	}
	workspace.SortEntries(entries)
	got := ""
	var gotSb47 strings.Builder
	for _, entry := range entries {
		gotSb47.WriteString(entry.Name + ",")
	}
	got += gotSb47.String()
	if got != "a,Z,A.md,b.md," {
		t.Fatal(got)
	}
}
