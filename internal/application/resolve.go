package application

import (
	"io/fs"
	"path/filepath"

	"github.com/wahidyankf/media-glance/internal/domain/workspace"
)

// ResolvePath resolves a workspace-relative name beneath root, following symbolic links, and refuses a name that
// escapes the root or names a special file. It returns the canonical path and its description.
func ResolvePath(paths Paths, root, name string) (string, fs.FileInfo, error) {
	if err := workspace.CheckName(name); err != nil {
		return "", nil, err
	}
	path, err := paths.EvalSymlinks(filepath.Join(root, name))
	if err != nil {
		return "", nil, err
	}
	rel, err := paths.Rel(root, path)
	if err != nil || workspace.Escapes(rel) {
		return "", nil, workspace.ErrEscapesWorkspace
	}
	info, err := paths.Stat(path)
	if err != nil {
		return "", nil, err
	}
	if !info.IsDir() && !info.Mode().IsRegular() {
		return "", nil, workspace.ErrSpecialFile
	}
	return path, info, nil
}
