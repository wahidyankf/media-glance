// Package testkit holds in-memory doubles of the application's outbound ports for unit tests. Only test files import
// it.
package testkit

import (
	"bytes"
	"errors"
	"io"
	"io/fs"
	"path/filepath"
	"regexp"
	"strings"
	"testing/fstest"
	"time"

	"github.com/wahidyankf/media-glance/internal/application"
	"github.com/wahidyankf/media-glance/internal/domain/preview"
)

// ErrBoundary is the failure a double injects.
var ErrBoundary = errors.New("injected boundary failure")

// Root is the canonical workspace root of the in-memory file system.
const Root = "/workspace"

const fileMode = 0o700

// FS is a mutable in-memory host file system rooted at Root. Each operation is a field, so a test replaces one to
// inject a failure; Paths and Workspace read the fields on every call.
type FS struct {
	Files    fstest.MapFS
	Eval     func(path string) (string, error)
	Rel      func(base, target string) (string, error)
	Stat     func(path string) (fs.FileInfo, error)
	Lstat    func(path string) (fs.FileInfo, error)
	ReadFile func(path string) ([]byte, error)
	ReadDir  func(path string) ([]fs.DirEntry, error)
	Readlink func(path string) (string, error)
	Open     func(path string) (io.ReadSeekCloser, error)
	SameFile func(a, b fs.FileInfo) bool
}

// Key maps an absolute path beneath Root to its name in Files.
func Key(name string) string {
	name = strings.TrimPrefix(filepath.Clean(name), Root)
	name = strings.TrimPrefix(name, "/")
	if name == "" {
		return "."
	}
	return name
}

// DefaultFiles is the workspace most tests start from.
func DefaultFiles() fstest.MapFS {
	return fstest.MapFS{
		".":                {Mode: fs.ModeDir | fileMode},
		"README.md":        {Data: []byte("# Title\n![asset](assets/x.png)\n")},
		"example.py":       {Data: []byte("def greet(name):\n\treturn f\"hello, {name}\"\n")},
		"find":             {Mode: fs.ModeDir | fileMode},
		"find/foo.go":      {Data: []byte("package find\n")},
		"find/foo.go.bak":  {Data: []byte("backup")},
		"find/xfoo.go":     {Data: []byte("substring")},
		"foo.go":           {Mode: fs.ModeDir | fileMode},
		"foo.go/other.txt": {Data: []byte("path substring")},
		"docs":             {Mode: fs.ModeDir | fileMode}, "docs/a.md": {Data: []byte("hello")},
		"assets": {Mode: fs.ModeDir | fileMode}, "assets/x.png": {Data: []byte("png")},
		"z.txt": {Data: []byte("text")}, "x.html": {Data: []byte("<script>unsafe</script>")},
		"unknown": {Data: []byte{0, 1}}, "big.txt": {Data: bytes.Repeat([]byte("a"), preview.PreviewLimit+1)},
		".git": {Mode: fs.ModeDir | fileMode}, "node_modules": {Mode: fs.ModeDir | fileMode},
	}
}

// NewFS returns a file system over DefaultFiles whose links resolve to themselves.
func NewFS() *FS {
	files := &FS{Files: DefaultFiles(), Rel: filepath.Rel}
	files.Eval = func(name string) (string, error) {
		if _, err := fs.Stat(files.Files, Key(name)); err != nil {
			return "", err
		}
		return filepath.Clean(name), nil
	}
	files.Stat = func(name string) (fs.FileInfo, error) { return fs.Stat(files.Files, Key(name)) }
	files.Lstat = func(name string) (fs.FileInfo, error) { return files.Stat(name) }
	files.ReadFile = func(name string) ([]byte, error) { return fs.ReadFile(files.Files, Key(name)) }
	files.ReadDir = func(name string) ([]fs.DirEntry, error) { return fs.ReadDir(files.Files, Key(name)) }
	files.Readlink = func(string) (string, error) { return "", fs.ErrInvalid }
	files.Open = func(name string) (io.ReadSeekCloser, error) {
		data, err := files.ReadFile(name)
		if err != nil {
			return nil, err
		}
		return &ReadStream{Reader: bytes.NewReader(data)}, nil
	}
	files.SameFile = func(a, b fs.FileInfo) bool { return a.Name() == b.Name() }
	return files
}

// Paths returns the file system as the application's Paths port.
func (f *FS) Paths() Paths { return Paths{fs: f} }

// Workspace returns a workspace capability over the file system.
func (f *FS) Workspace() *Workspace { return &Workspace{FS: f} }

// Paths is the Paths port over an FS.
type Paths struct{ fs *FS }

// EvalSymlinks forwards to FS.Eval.
func (p Paths) EvalSymlinks(path string) (string, error) { return p.fs.Eval(path) }

// Rel forwards to FS.Rel.
func (p Paths) Rel(base, target string) (string, error) { return p.fs.Rel(base, target) }

// Stat forwards to FS.Stat.
func (p Paths) Stat(path string) (fs.FileInfo, error) { return p.fs.Stat(path) }

// Lstat forwards to FS.Lstat.
func (p Paths) Lstat(path string) (fs.FileInfo, error) { return p.fs.Lstat(path) }

// Readlink forwards to FS.Readlink.
func (p Paths) Readlink(path string) (string, error) { return p.fs.Readlink(path) }

// SameFile forwards to FS.SameFile.
func (p Paths) SameFile(a, b fs.FileInfo) bool { return p.fs.SameFile(a, b) }

// Workspace is a workspace capability whose names resolve beneath Root of its FS.
type Workspace struct {
	FS       *FS
	CloseErr error
	OpenDirs func(name string) (fs.ReadDirFile, error)
}

// Open opens a file through FS.Open.
func (w *Workspace) Open(name string) (io.ReadSeekCloser, error) { return w.FS.Open(Root + "/" + name) }

// OpenDir opens a directory for batched reads, through OpenDirs when it is set.
func (w *Workspace) OpenDir(name string) (fs.ReadDirFile, error) {
	if w.OpenDirs != nil {
		return w.OpenDirs(name)
	}
	entries, err := w.FS.ReadDir(Root + "/" + name)
	if err != nil {
		return nil, err
	}
	info, err := w.FS.Stat(Root + "/" + name)
	if err != nil {
		return nil, err
	}
	return &ReadDir{Entries: entries, Info: info}, nil
}

// Stat describes a name through FS.Stat.
func (w *Workspace) Stat(name string) (fs.FileInfo, error) { return w.FS.Stat(Root + "/" + name) }

// ReadDir lists a directory through FS.ReadDir.
func (w *Workspace) ReadDir(name string) ([]fs.DirEntry, error) {
	return w.FS.ReadDir(Root + "/" + name)
}

// Close returns CloseErr.
func (w *Workspace) Close() error { return w.CloseErr }

// ReadDir is an open directory that returns Entries in batches.
type ReadDir struct {
	Entries []fs.DirEntry
	Info    fs.FileInfo
	ReadErr error
	OnRead  func()
	OnClose func() error

	index int
}

// ReadDir returns the next batch of at most n entries, or all of them when n is not positive.
func (m *ReadDir) ReadDir(count int) ([]fs.DirEntry, error) {
	if m.index >= len(m.Entries) {
		return nil, io.EOF
	}
	end := len(m.Entries)
	if count > 0 && end-m.index > count {
		end = m.index + count
	}
	entries := m.Entries[m.index:end]
	m.index = end
	if m.OnRead != nil {
		m.OnRead()
	}
	return entries, m.ReadErr
}

// Read refuses: a directory has no content.
func (m *ReadDir) Read([]byte) (int, error) { return 0, fs.ErrInvalid }

// Stat returns Info.
func (m *ReadDir) Stat() (fs.FileInfo, error) { return m.Info, nil }

// Close runs OnClose when it is set.
func (m *ReadDir) Close() error {
	if m.OnClose != nil {
		return m.OnClose()
	}
	return nil
}

// ReadStream is file content whose read and close can fail.
type ReadStream struct {
	*bytes.Reader

	CloseErr, ReadErr error
}

// Read returns ReadErr when it is set.
func (r *ReadStream) Read(b []byte) (int, error) {
	if r.ReadErr != nil {
		return 0, r.ReadErr
	}
	return r.Reader.Read(b)
}

// Close returns CloseErr.
func (r *ReadStream) Close() error { return r.CloseErr }

// imageTarget finds the target of each Markdown image.
var imageTarget = regexp.MustCompile(`!\[[^\]]*\]\(([^)]+)\)`)

// Renderer is a Renderer port double: Markdown returns the document's image targets as assets.
type Renderer struct {
	MarkdownErr error
	StyleErr    error
	Highlighted string
	Rendered    string
}

// Markdown returns Rendered and the targets of the document's images relative to the workspace, or MarkdownErr.
func (r Renderer) Markdown(source []byte, document string) (string, []string, error) {
	if r.MarkdownErr != nil {
		return "", nil, r.MarkdownErr
	}
	var assets []string
	for _, match := range imageTarget.FindAllSubmatch(source, -1) {
		assets = append(assets, filepath.ToSlash(filepath.Join(filepath.Dir(document), string(match[1]))))
	}
	return r.Rendered, assets, nil
}

// Highlight returns Highlighted, and whether it is set.
func (r Renderer) Highlight(string, []byte) (string, bool) { return r.Highlighted, r.Highlighted != "" }

// StyleSheet returns a fixed stylesheet, or StyleErr.
func (r Renderer) StyleSheet() ([]byte, error) {
	if r.StyleErr != nil {
		return nil, r.StyleErr
	}
	return []byte(".chroma{}"), nil
}

// Clock is a Clock port double. Timers fire as soon as they are reset; tickers never tick unless Ticks is set.
type Clock struct {
	NowFn  func() time.Time
	Ticks  chan time.Time
	Timers func(d time.Duration) *application.Timer
	After  func(d time.Duration, f func())
}

// Now returns NowFn() or a fixed instant.
func (c *Clock) Now() time.Time {
	if c.NowFn != nil {
		return c.NowFn()
	}
	return time.Unix(123, 0)
}

// NewTimer returns Timers(d), or a timer that fires as soon as it is reset.
func (c *Clock) NewTimer(d time.Duration) *application.Timer {
	if c.Timers != nil {
		return c.Timers(d)
	}
	return FiringTimer()
}

// NewTicker returns a ticker on Ticks, or one that never ticks.
func (c *Clock) NewTicker(time.Duration) *application.Ticker {
	ticks := c.Ticks
	if ticks == nil {
		ticks = make(chan time.Time)
	}
	return &application.Ticker{C: ticks, Stop: func() {}}
}

// AfterFunc calls After when it is set, and otherwise does nothing.
func (c *Clock) AfterFunc(d time.Duration, f func()) {
	if c.After != nil {
		c.After(d, f)
	}
}

// FiringTimer returns a timer that fires as soon as it is reset, so a stream never waits on the wall clock.
func FiringTimer() *application.Timer {
	fired := make(chan time.Time, 1)
	return &application.Timer{
		C: fired,
		Stop: func() bool {
			select {
			case <-fired:
				return false
			default:
				return true
			}
		},
		Reset: func(time.Duration) bool {
			select {
			case fired <- time.Time{}:
			default:
			}
			return true
		},
	}
}

// Diag is a Diagnostics double that keeps every report.
type Diag struct {
	Lines []string
}

// Report keeps "label: err".
func (d *Diag) Report(label string, err error) {
	d.Lines = append(d.Lines, label+": "+err.Error())
}

// Subscription returns a subscription double whose events and errors the test sends and whose folders it records.
func Subscription() (chan struct{}, chan error, *application.Subscription) {
	events := make(chan struct{}, 8)
	errs := make(chan error, 8)
	var paths []string
	sub := &application.Subscription{
		Events: events, Errors: errs, Add: func(s string) error { paths = append(paths, s); return nil },
		Close: func() error { return nil }, List: func() []string { return paths },
	}
	return events, errs, sub
}
