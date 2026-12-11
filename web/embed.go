// Package web holds the viewer's frontend: the page shell, scripts, styles, fonts, and the generated vendor modules.
package web

import (
	"embed"
	"io/fs"
)

//go:embed *
var assets embed.FS

// Assets returns the frontend files, named relative to this folder.
func Assets() fs.FS {
	return assets
}
