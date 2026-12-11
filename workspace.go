package main

import (
	"github.com/wahidyankf/media-glance/internal/adapters/out/fsworkspace"
	"github.com/wahidyankf/media-glance/internal/application"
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
