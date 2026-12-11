package main

import (
	"io/fs"

	"github.com/wahidyankf/media-glance/internal/application"
	"github.com/wahidyankf/media-glance/internal/domain/preview"
)

func resolvePath(root, name string) (string, fs.FileInfo, error) {
	return application.ResolvePath(hostPaths{}, root, name)
}

const previewLimit = preview.PreviewLimit
