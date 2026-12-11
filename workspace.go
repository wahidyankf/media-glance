package main

import (
	"errors"
	"github.com/wahidyankf/media-glance/internal/adapters/out/fsworkspace"
	"github.com/wahidyankf/media-glance/internal/application"
	"io"
	"io/fs"
)

// workspaceFiles is the capability held for the server's lifetime.
type workspaceFiles = application.Workspace

// workspaceOps are the file system calls of a served workspace; a root test replaces them during the migration.
var workspaceOps = fsworkspace.System()

func openWorkspace(name string) (workspaceFiles, error) {
	root, err := fsworkspace.NewOpener(workspaceOps).Open(name)
	if err != nil {
		return nil, err
	}
	return root, nil
}

func (v *viewer) resolve(name string) (string, fs.FileInfo, error) {
	path, _, e := resolvePath(v.root, name)
	if e != nil {
		return "", nil, e
	}
	relative, e := host.rel(v.root, path)
	if e != nil {
		return "", nil, e
	}
	info, e := v.files.Stat(relative)
	if e != nil {
		return "", nil, e
	}
	return path, info, nil
}
func (v *viewer) open(path string) (io.ReadSeekCloser, error) {
	relative, e := host.rel(v.root, path)
	if e != nil {
		return nil, e
	}
	return v.files.Open(relative)
}
func (v *viewer) readDirectory(path string) ([]fs.DirEntry, error) {
	relative, e := host.rel(v.root, path)
	if e != nil {
		return nil, e
	}
	return v.files.ReadDir(relative)
}
func (v *viewer) openDirectory(path string) (fs.ReadDirFile, error) {
	relative, e := host.rel(v.root, path)
	if e != nil {
		return nil, e
	}
	return v.files.OpenDir(relative)
}
func (v *viewer) readContent(path string) ([]byte, error) {
	file, e := v.open(path)
	if e != nil {
		return nil, e
	}
	content, readErr := io.ReadAll(io.LimitReader(file, previewLimit))
	closeErr := file.Close()
	return content, errors.Join(readErr, closeErr)
}
