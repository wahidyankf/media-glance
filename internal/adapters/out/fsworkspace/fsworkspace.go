// Package fsworkspace adapts the host file system to the application's Workspace and Paths ports. A workspace is an
// os.Root, so every read stays beneath the opened directory.
package fsworkspace

import (
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
)

// NativeRoot is the part of an *os.Root a workspace uses.
type NativeRoot interface {
	Open(name string) (*os.File, error)
	Stat(name string) (fs.FileInfo, error)
	Close() error
}

// Ops are the file system calls the workspace adapter forwards to.
type Ops struct {
	OpenRoot  func(name string) (*os.Root, error)
	ReadDir   func(directory *os.File, n int) ([]fs.DirEntry, error)
	CloseFile func(c io.Closer) error
}

// System returns the operations of the host file system.
func System() Ops {
	return Ops{OpenRoot: os.OpenRoot, ReadDir: (*os.File).ReadDir, CloseFile: closeFile}
}

func closeFile(c io.Closer) error {
	return c.Close() //nolint:wrapcheck // the close error text is printed as command line output and must stay byte-identical
}

// Opener opens workspaces.
type Opener struct {
	ops Ops
}

// NewOpener returns an opener over ops.
func NewOpener(ops Ops) *Opener {
	return &Opener{ops: ops}
}

// Open opens the directory name as a rooted workspace.
func (o *Opener) Open(name string) (*Rooted, error) {
	root, err := o.ops.OpenRoot(name)
	if err != nil {
		return nil, err
	}
	return NewRooted(root, o.ops), nil
}

// Rooted is a workspace whose every name is resolved beneath its native root.
type Rooted struct {
	root NativeRoot
	ops  Ops
}

// NewRooted returns a workspace over an opened native root.
func NewRooted(root NativeRoot, ops Ops) *Rooted {
	return &Rooted{root: root, ops: ops}
}

// Open opens a file beneath the root.
func (r *Rooted) Open(name string) (io.ReadSeekCloser, error) { return r.root.Open(name) }

// OpenDir opens a directory beneath the root for batched reads.
func (r *Rooted) OpenDir(name string) (fs.ReadDirFile, error) { return r.root.Open(name) }

// Stat describes a name beneath the root.
func (r *Rooted) Stat(name string) (fs.FileInfo, error) { return r.root.Stat(name) }

// Close releases the root.
func (r *Rooted) Close() error { return r.root.Close() }

// ReadDir lists a directory beneath the root.
func (r *Rooted) ReadDir(name string) ([]fs.DirEntry, error) {
	directory, err := r.root.Open(name)
	if err != nil {
		return nil, err
	}
	entries, readErr := r.ops.ReadDir(directory, -1)
	closeErr := r.ops.CloseFile(directory)
	return entries, errors.Join(readErr, closeErr)
}

// PathOps are the path calls the resolver forwards to.
type PathOps struct {
	EvalSymlinks func(path string) (string, error)
	Rel          func(base, target string) (string, error)
	Stat         func(path string) (fs.FileInfo, error)
	Lstat        func(path string) (fs.FileInfo, error)
	Readlink     func(path string) (string, error)
	SameFile     func(a, b fs.FileInfo) bool
}

// SystemPaths returns the path operations of the host.
func SystemPaths() PathOps {
	return PathOps{
		EvalSymlinks: filepath.EvalSymlinks, Rel: filepath.Rel, Stat: os.Stat, Lstat: os.Lstat, Readlink: os.Readlink,
		SameFile: os.SameFile,
	}
}

// Paths forwards each port call to one path operation.
type Paths struct {
	ops PathOps
}

// NewPaths returns a resolver over ops.
func NewPaths(ops PathOps) *Paths {
	return &Paths{ops: ops}
}

// EvalSymlinks resolves every symbolic link in path.
func (p *Paths) EvalSymlinks(path string) (string, error) { return p.ops.EvalSymlinks(path) }

// Rel returns target relative to base.
func (p *Paths) Rel(base, target string) (string, error) { return p.ops.Rel(base, target) }

// Stat describes path, following links.
func (p *Paths) Stat(path string) (fs.FileInfo, error) { return p.ops.Stat(path) }

// Lstat describes path without following a final link.
func (p *Paths) Lstat(path string) (fs.FileInfo, error) { return p.ops.Lstat(path) }

// Readlink returns the target of a symbolic link.
func (p *Paths) Readlink(path string) (string, error) { return p.ops.Readlink(path) }

// SameFile reports whether two descriptions name the same file.
func (p *Paths) SameFile(a, b fs.FileInfo) bool { return p.ops.SameFile(a, b) }
