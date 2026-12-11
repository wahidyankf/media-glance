package main

import (
	"io/fs"
	"path/filepath"

	"github.com/wahidyankf/media-glance/internal/domain/preview"
	"github.com/wahidyankf/media-glance/internal/domain/workspace"
)

func resolvePath(root, name string) (string, fs.FileInfo, error) {
	if err := workspace.CheckName(name); err != nil {
		return "", nil, err
	}
	path, err := host.eval(filepath.Join(root, name))
	if err != nil {
		return "", nil, err
	}
	rel, err := host.rel(root, path)
	if err != nil || workspace.Escapes(rel) {
		return "", nil, workspace.ErrEscapesWorkspace
	}
	info, err := host.stat(path)
	if err != nil {
		return "", nil, err
	}
	if !info.IsDir() && !info.Mode().IsRegular() {
		return "", nil, workspace.ErrSpecialFile
	}
	return path, info, nil
}

const previewLimit = preview.PreviewLimit
