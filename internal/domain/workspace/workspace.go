// Package workspace holds the pure rules for naming, containing, and listing files beneath a workspace root.
package workspace

import (
	"errors"
	"path/filepath"
	"sort"
	"strings"
)

// The sentinel errors of a refused workspace path. Their text is part of the command line's output.
var (
	ErrInvalidPath      = errors.New("invalid workspace path")
	ErrParentTraversal  = errors.New("parent traversal is forbidden")
	ErrEscapesWorkspace = errors.New("path escapes workspace")
	ErrSpecialFile      = errors.New("special files cannot be viewed")
)

// The kinds of a listed entry.
const (
	KindFile      = "file"
	KindDirectory = "directory"
)

// Entry is one listed child of a workspace folder.
type Entry struct {
	Name string
	Path string
	Kind string
	Size int64
}

// CheckName refuses a requested name that is absolute, holds a NUL byte, or climbs with a parent element.
func CheckName(name string) error {
	if strings.ContainsRune(name, 0) || filepath.IsAbs(name) {
		return ErrInvalidPath
	}
	for _, part := range strings.Split(filepath.ToSlash(name), "/") {
		if part == ".." {
			return ErrParentTraversal
		}
	}
	return nil
}

// Escapes reports whether a path relative to the workspace root leaves the root.
func Escapes(rel string) bool {
	return rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

// Excluded reports whether a folder name is left out of listings and search.
func Excluded(name string) bool {
	return name == ".git" || name == "node_modules" || name == ".cache" || name == "worktrees"
}

// SortEntries orders folders before files, then names without regard to letter case.
func SortEntries(entries []Entry) {
	sort.Slice(entries, func(i, j int) bool {
		if entries[i].Kind != entries[j].Kind {
			return entries[i].Kind == KindDirectory
		}
		return strings.ToLower(entries[i].Name) < strings.ToLower(entries[j].Name)
	})
}
