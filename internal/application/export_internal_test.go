package application

import (
	"io"
	"io/fs"
)

// The browser's capability reads, exported for the external tests of this package.

func (b *Browser) Resolve(name string) (string, fs.FileInfo, error) { return b.resolve(name) }

func (b *Browser) OpenPath(path string) (io.ReadSeekCloser, error) { return b.open(path) }

func (b *Browser) ReadDirectory(path string) ([]fs.DirEntry, error) { return b.readDirectory(path) }

func (b *Browser) OpenDirectory(path string) (fs.ReadDirFile, error) { return b.openDirectory(path) }

func (b *Browser) ReadContent(path string) ([]byte, error) { return b.readContent(path) }
