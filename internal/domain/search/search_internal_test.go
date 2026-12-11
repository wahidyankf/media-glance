package search

import (
	"fmt"
	"testing"
)

func TestRankSearchOrdersMatchKindsAndFoldsCase(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name, path, query string
		wantRank, first   int
	}{
		{"Foo.go", "src/Foo.go", "foo.go", 0, 0},
		{"Foo.go.bak", "src/Foo.go.bak", "foo.go", 1, 0},
		{"xfoo.go", "src/xfoo.go", "foo.go", 2, 1},
		{"other.txt", "foo.go/other.txt", "foo.go", 3, 0},
		{"f_o_o.txt", "src/f_o_o.txt", "foo", 4, 4},
		{"longfoo.txt", "src/longfoo.txt", "foo", 2, 4},
		{"other.txt", "x/dir/foo/other.txt", "foo", 3, 6},
	}
	for _, test := range cases {
		t.Run(test.path, func(t *testing.T) {
			t.Parallel()

			result, ok := Rank(test.name, test.path, Fold(test.query))
			if !ok || result.rank != test.wantRank || result.first != test.first {
				t.Fatalf("rank=%d first=%d matched=%t, want rank %d first %d", result.rank, result.first, ok, test.wantRank, test.first)
			}
		})
	}
	gap, first, ok := subsequenceScore([]rune("abxcde"), []rune("ace"))
	if !ok || gap != 3 || first != 0 {
		t.Fatalf("subsequence score=(%d,%d,%t)", gap, first, ok)
	}
}

func TestSearchCandidateRetentionStaysAtLimitAndKeepsBest(t *testing.T) {
	t.Parallel()

	results := []Ranked{}
	truncated := false
	for index := 99; index >= 0; index-- {
		name := fmt.Sprintf("file-%03d.go", index)
		candidate := Ranked{entry: Entry{Name: name, Path: name}, rank: 0, gap: 0, first: 0}
		results, truncated = Retain(results, candidate, MaxResults)
		if len(results) > MaxResults {
			t.Fatalf("retained %d candidates", len(results))
		}
	}
	if !truncated || len(results) != MaxResults {
		t.Fatalf("retained %d candidates, truncated=%t", len(results), truncated)
	}
	if results[0].entry.Path != "file-000.go" || results[len(results)-1].entry.Path != "file-049.go" {
		t.Fatalf("retained unexpected range %q..%q", results[0].entry.Path, results[len(results)-1].entry.Path)
	}
}

// scored returns a result for an unnamed file at path with the given scores.
func scored(path string, rank, gap, first int) Ranked {
	return Ranked{entry: Entry{Name: "", Path: path}, rank: rank, gap: gap, first: first}
}

func TestSearchResultComparisonUsesEveryScoreField(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name string
		a, b Ranked
		less bool
	}{
		{"rank", scored("", 0, 0, 0), scored("", 1, 0, 0), true},
		{"gap", scored("", 1, 1, 0), scored("", 1, 2, 0), true},
		{"first", scored("", 1, 2, 1), scored("", 1, 2, 2), true},
		{"path length", scored("a", 0, 0, 0), scored("long", 0, 0, 0), true},
		{"lexical", scored("a", 0, 0, 0), scored("b", 0, 0, 0), true},
	}
	for _, test := range cases {
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()

			if got := Less(test.a, test.b); got != test.less {
				t.Fatalf("less=%t, want %t", got, test.less)
			}
		})
	}
}

func TestSearchRunePositionAndEmptySubsequence(t *testing.T) {
	t.Parallel()

	if got := runePosition("éclair", "air"); got != 3 {
		t.Fatalf("rune position=%d, want 3", got)
	}
	if got := runePosition("abc", "z"); got != 0 {
		t.Fatalf("missing rune position=%d, want 0", got)
	}
	if gap, first, matched := subsequenceScore([]rune("abc"), nil); gap != 0 || first != 0 || !matched {
		t.Fatalf("empty query score=(%d,%d,%t)", gap, first, matched)
	}
}
