package application

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"net/url"
	"path/filepath"
	"unicode/utf8"

	"github.com/wahidyankf/media-glance/internal/domain/preview"
	"github.com/wahidyankf/media-glance/internal/domain/search"
	"github.com/wahidyankf/media-glance/internal/domain/workspace"
)

// headBytes is how much of a file over the preview limit is read to classify it.
const headBytes = 8192

// The public texts of browse failures.
const (
	textDirectoryUnavailable = "directory is unavailable"
	textCannotReadDirectory  = "cannot read directory"
	textFileUnavailable      = "file is unavailable"
	textCannotReadFile       = "cannot read file"
	textCannotRender         = "cannot render document"
	textCannotStyle          = "cannot render syntax stylesheet"
	textQueryTooLong         = "query is too long"
)

// The kinds of a previewed file whose content the viewer shows.
const (
	kindMarkdown = "markdown"
	kindText     = "text"
)

// Tree is the listing of one workspace folder.
type Tree struct {
	Path    string
	Entries []workspace.Entry
}

// FileView is what the viewer shows for one file.
type FileView struct {
	Path string
	Name string
	Kind string
	Size int64
	URL  string
	HTML string
	Text string
}

// RawFile is an opened workspace file for a client to download. The caller closes Content.
type RawFile struct {
	Name    string
	Path    string
	Info    fs.FileInfo
	Content io.ReadSeekCloser
}

// SearchResult is the answer to a finder query.
type SearchResult struct {
	Entries    []search.Entry
	Incomplete bool
}

// BrowseDeps are the ports a browser uses besides its workspace.
type BrowseDeps struct {
	Paths  Paths
	Render Renderer
	Clock  Clock
	Diag   Diagnostics
}

// Browser answers the viewer's questions about one workspace: folders, files, raw content, and search.
type Browser struct {
	root   string
	files  Workspace
	deps   BrowseDeps
	limits search.Limits
}

// NewBrowser returns a browser over the workspace opened at the canonical root.
func NewBrowser(root string, files Workspace, deps BrowseDeps) *Browser {
	return &Browser{root: root, files: files, deps: deps, limits: search.DefaultLimits()}
}

// Root returns the canonical workspace root.
func (b *Browser) Root() string { return b.root }

// Tree lists a folder: excluded folders and unresolvable entries are left out, folders come first.
func (b *Browser) Tree(name string) (Tree, error) {
	path, info, err := b.resolve(name)
	if err != nil || !info.IsDir() {
		return Tree{}, failure(KindNotFound, textDirectoryUnavailable, err)
	}
	entries, err := b.readDirectory(path)
	if err != nil {
		return Tree{}, failure(KindForbidden, textCannotReadDirectory, err)
	}
	listed := []workspace.Entry{}
	for _, entry := range entries {
		if workspace.Excluded(entry.Name()) {
			continue
		}
		rel := filepath.ToSlash(filepath.Join(name, entry.Name()))
		_, info, err := b.resolve(rel)
		if err != nil {
			continue
		}
		kind := workspace.KindFile
		if info.IsDir() {
			kind = workspace.KindDirectory
		}
		listed = append(listed, workspace.Entry{Name: entry.Name(), Path: rel, Kind: kind, Size: info.Size()})
	}
	workspace.SortEntries(listed)
	return Tree{Path: name, Entries: listed}, nil
}

// File returns the preview of a regular file: rendered Markdown, highlighted text, or only its details.
func (b *Browser) File(name string) (FileView, error) {
	path, info, err := b.resolve(name)
	if err != nil || !info.Mode().IsRegular() {
		return FileView{}, failure(KindNotFound, textFileUnavailable, err)
	}
	file, err := b.open(path)
	if err != nil {
		return FileView{}, failure(KindForbidden, textCannotReadFile, err)
	}
	defer func() {
		if closeErr := file.Close(); closeErr != nil {
			b.deps.Diag.Report("file close", closeErr)
		}
	}()
	limit := int64(preview.PreviewLimit)
	if info.Size() > limit {
		limit = headBytes
	}
	content, err := io.ReadAll(io.LimitReader(file, limit))
	if err != nil {
		return FileView{}, failure(KindInternal, textCannotReadFile, err)
	}
	view := FileView{
		Path: name, Name: filepath.Base(name), Kind: preview.Kind(name, content, info.Size()), Size: info.Size(),
		URL: "api/raw?path=" + url.QueryEscape(name),
	}
	switch view.Kind {
	case kindMarkdown:
		html, _, err := b.deps.Render.Markdown(content, name)
		if err != nil {
			return FileView{}, failure(KindInternal, textCannotRender, err)
		}
		view.HTML = html
	case kindText:
		view.Text = string(content)
		view.HTML, _ = b.deps.Render.Highlight(name, content)
	}
	return view, nil
}

// Raw opens a regular file for download.
func (b *Browser) Raw(name string) (RawFile, error) {
	path, info, err := b.resolve(name)
	if err != nil || !info.Mode().IsRegular() {
		return RawFile{}, failure(KindNotFound, textFileUnavailable, err)
	}
	file, err := b.open(path)
	if err != nil {
		return RawFile{}, failure(KindForbidden, textCannotReadFile, err)
	}
	return RawFile{Name: filepath.Base(name), Path: path, Info: info, Content: file}, nil
}

// SyntaxCSS returns the syntax highlighting stylesheet.
func (b *Browser) SyntaxCSS() ([]byte, error) {
	css, err := b.deps.Render.StyleSheet()
	if err != nil {
		return nil, failure(KindInternal, textCannotStyle, err)
	}
	return css, nil
}

// Search finds files whose names or paths match query within the default limits.
func (b *Browser) Search(ctx context.Context, query string) (SearchResult, error) {
	if utf8.RuneCountInString(query) > search.MaxQueryRunes {
		return SearchResult{}, failure(KindInvalid, textQueryTooLong, nil)
	}
	if query == "" {
		return SearchResult{Entries: []search.Entry{}}, nil
	}
	entries, incomplete := b.Scan(ctx, query, b.limits)
	return SearchResult{Entries: entries, Incomplete: incomplete}, nil
}

// resolve resolves a name and describes it through the workspace capability, which the containment check above
// cannot be bypassed by.
func (b *Browser) resolve(name string) (string, fs.FileInfo, error) {
	path, _, err := ResolvePath(b.deps.Paths, b.root, name)
	if err != nil {
		return "", nil, err
	}
	relative, err := b.deps.Paths.Rel(b.root, path)
	if err != nil {
		return "", nil, err
	}
	info, err := b.files.Stat(relative)
	if err != nil {
		return "", nil, err
	}
	return path, info, nil
}

func (b *Browser) open(path string) (io.ReadSeekCloser, error) {
	relative, err := b.deps.Paths.Rel(b.root, path)
	if err != nil {
		return nil, err
	}
	return b.files.Open(relative)
}

func (b *Browser) readDirectory(path string) ([]fs.DirEntry, error) {
	relative, err := b.deps.Paths.Rel(b.root, path)
	if err != nil {
		return nil, err
	}
	return b.files.ReadDir(relative)
}

func (b *Browser) openDirectory(path string) (fs.ReadDirFile, error) {
	relative, err := b.deps.Paths.Rel(b.root, path)
	if err != nil {
		return nil, err
	}
	return b.files.OpenDir(relative)
}

func (b *Browser) readContent(path string) ([]byte, error) {
	file, err := b.open(path)
	if err != nil {
		return nil, err
	}
	content, readErr := io.ReadAll(io.LimitReader(file, preview.PreviewLimit))
	closeErr := file.Close()
	return content, errors.Join(readErr, closeErr)
}
