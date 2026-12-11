// Package search ranks workspace file names against a finder query and keeps the best results within a limit.
package search

import (
	"sort"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

// The limits of one finder query.
const (
	MaxEntries    = 50_000
	MaxDepth      = 64
	MaxResults    = 50
	BatchSize     = 256
	MaxQueryRunes = 256
	TimeLimit     = 2 * time.Second
)

// The rank of each kind of match, best first.
const (
	rankExact = iota
	rankPrefix
	rankNameContains
	rankPathContains
	rankSubsequence
)

// Entry is one file the finder returns.
type Entry struct {
	Name string
	Path string
}

// Limits bounds one traversal of the workspace.
type Limits struct {
	Entries int
	Depth   int
	Results int
	Batch   int
	Time    time.Duration
}

// DefaultLimits returns the limits a served finder query uses.
func DefaultLimits() Limits {
	return Limits{Entries: MaxEntries, Depth: MaxDepth, Results: MaxResults, Batch: BatchSize, Time: TimeLimit}
}

// Valid reports whether every limit allows at least one step.
func (l Limits) Valid() bool {
	return l.Entries > 0 && l.Depth >= 0 && l.Results > 0 && l.Batch > 0 && l.Time > 0
}

// Ranked is a matching entry with the scores that order it.
type Ranked struct {
	entry Entry
	rank  int
	gap   int
	first int
}

// Rank scores a file against a query already folded with Fold, and reports whether it matches at all.
func Rank(name, path, query string) (Ranked, bool) {
	base := Fold(name)
	pathFolded := Fold(path)
	var rank int
	gap, first := 0, 0
	switch {
	case base == query:
		rank = rankExact
	case strings.HasPrefix(base, query):
		rank = rankPrefix
	case strings.Contains(base, query):
		rank = rankNameContains
		first = runePosition(base, query)
	case strings.Contains(pathFolded, query):
		rank = rankPathContains
		first = runePosition(pathFolded, query)
	default:
		var matched bool
		gap, first, matched = subsequenceScore([]rune(pathFolded), []rune(query))
		if !matched {
			return Ranked{}, false
		}
		rank = rankSubsequence
	}
	return Ranked{entry: Entry{Name: name, Path: path}, rank: rank, gap: gap, first: first}, true
}

// Retain inserts a candidate into results sorted best first, keeps at most limit of them, and reports whether a
// result was dropped.
func Retain(results []Ranked, candidate Ranked, limit int) ([]Ranked, bool) {
	index := sort.Search(len(results), func(index int) bool { return Less(candidate, results[index]) })
	if len(results) < limit {
		results = append(results, Ranked{})
		copy(results[index+1:], results[index:])
		results[index] = candidate
		return results, false
	}
	if index >= limit {
		return results, true
	}
	results = append(results, Ranked{})
	copy(results[index+1:], results[index:limit])
	results[index] = candidate
	return results[:limit], true
}

// Less orders two ranked entries by rank, gap, first match, path length, and path.
func Less(left, right Ranked) bool {
	if left.rank != right.rank {
		return left.rank < right.rank
	}
	if left.gap != right.gap {
		return left.gap < right.gap
	}
	if left.first != right.first {
		return left.first < right.first
	}
	if len(left.entry.Path) != len(right.entry.Path) {
		return len(left.entry.Path) < len(right.entry.Path)
	}
	return left.entry.Path < right.entry.Path
}

// Entries returns the files of ranked results in order.
func Entries(results []Ranked) []Entry {
	entries := make([]Entry, len(results))
	for i, result := range results {
		entries[i] = result.entry
	}
	return entries
}

// Fold lowers the letter case of text so that a query matches in any case.
func Fold(value string) string {
	return strings.Map(unicode.ToLower, value)
}

func runePosition(haystack, needle string) int {
	before, _, ok := strings.Cut(haystack, needle)
	if !ok {
		return 0
	}
	return utf8.RuneCountInString(before)
}

func subsequenceScore(value, query []rune) (int, int, bool) {
	if len(query) == 0 {
		return 0, 0, true
	}
	queryIndex, first, previous, gap := 0, -1, -1, 0
	for index, character := range value {
		if character != query[queryIndex] {
			continue
		}
		if first < 0 {
			first = index
		} else {
			gap += index - previous - 1
		}
		previous = index
		queryIndex++
		if queryIndex == len(query) {
			return gap, first, true
		}
	}
	return 0, 0, false
}
