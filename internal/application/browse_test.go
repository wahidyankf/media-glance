package application_test

import (
	"bytes"
	"context"
	"errors"
	"io"
	"io/fs"
	"strings"
	"testing"

	"github.com/wahidyankf/media-glance/internal/application"
	"github.com/wahidyankf/media-glance/internal/domain/search"
	"github.com/wahidyankf/media-glance/internal/testkit"
)

// kindOf returns the kind of a use case failure.
func kindOf(err error) application.Kind {
	kind, _ := application.KindOf(err)
	return kind
}

func TestBrowserTreeListsFoldersFirstAndSkipsExcluded(t *testing.T) {
	t.Parallel()

	browser, files, _ := newBrowser(t)
	files.Files["dangling"] = fstestFile()
	eval := files.Eval
	files.Eval = func(name string) (string, error) {
		if strings.HasSuffix(name, "dangling") {
			return "", fs.ErrNotExist
		}
		return eval(name)
	}
	tree, err := browser.Tree("")
	if err != nil {
		t.Fatal(err)
	}
	names := make([]string, 0, len(tree.Entries))
	for _, entry := range tree.Entries {
		names = append(names, entry.Name)
	}
	got := strings.Join(names, ",")
	want := "assets,docs,find,foo.go,big.txt,example.py,README.md,unknown,x.html,z.txt"
	if got != want {
		t.Fatalf("tree = %s, want %s", got, want)
	}
	if _, err := browser.Tree("missing"); kindOf(err) != application.KindNotFound {
		t.Fatalf("missing folder: %v", err)
	}
	if _, err := browser.Tree("z.txt"); kindOf(err) != application.KindNotFound {
		t.Fatalf("file as folder: %v", err)
	}
	files.ReadDir = func(string) ([]fs.DirEntry, error) { return nil, testkit.ErrBoundary }
	if _, err := browser.Tree(""); kindOf(err) != application.KindForbidden {
		t.Fatalf("unreadable folder: %v", err)
	}
}

// checkRenderedViews checks the rendered Markdown view and the highlighted text view.
func checkRenderedViews(t *testing.T, browser *application.Browser) {
	t.Helper()
	markdown, err := browser.File("README.md")
	if err != nil || markdown.Kind != "markdown" || markdown.HTML != "<h1>Title</h1>" || markdown.URL != "api/raw?path=README.md" {
		t.Fatalf("markdown view: %+v %v", markdown, err)
	}
	text, err := browser.File("example.py")
	if err != nil || text.Kind != "text" || text.HTML != "<pre>py</pre>" || !strings.Contains(text.Text, "greet") {
		t.Fatalf("text view: %+v %v", text, err)
	}
}

func TestBrowserFilePreviewsByKind(t *testing.T) {
	t.Parallel()

	browser, files, diag := newBrowserWith(t, testkit.Renderer{Rendered: "<h1>Title</h1>", Highlighted: "<pre>py</pre>"})
	checkRenderedViews(t, browser)
	stored, ok := files.Files["big.txt"]
	if !ok || stored == nil {
		t.Fatal("the fixture has no big.txt")
	}
	big, err := browser.File("big.txt")
	if err != nil || big.Text != "" || big.Size != int64(len(stored.Data)) {
		t.Fatalf("big view: kind=%s size=%d %v", big.Kind, big.Size, err)
	}
	if _, err := browser.File("docs"); kindOf(err) != application.KindNotFound {
		t.Fatalf("folder as file: %v", err)
	}
	checkFileReadFailures(t, browser, files, diag)
	failing, _, _ := newBrowserWith(t, testkit.Renderer{MarkdownErr: testkit.ErrBoundary})
	if _, err := failing.File("README.md"); kindOf(err) != application.KindInternal {
		t.Fatalf("render failure: %v", err)
	}
}

// checkFileReadFailures checks a file that cannot be opened, cannot be read, or fails to close.
func checkFileReadFailures(t *testing.T, browser *application.Browser, files *testkit.FS, diag *testkit.Diag) {
	t.Helper()
	open := files.Open
	files.Open = func(string) (io.ReadSeekCloser, error) { return nil, testkit.ErrBoundary }
	if _, err := browser.File("z.txt"); kindOf(err) != application.KindForbidden {
		t.Fatalf("unopenable file: %v", err)
	}
	files.Open = func(string) (io.ReadSeekCloser, error) {
		return &testkit.ReadStream{Reader: bytes.NewReader(nil), ReadErr: testkit.ErrBoundary}, nil
	}
	if _, err := browser.File("z.txt"); kindOf(err) != application.KindInternal {
		t.Fatalf("unreadable file: %v", err)
	}
	files.Open = func(name string) (io.ReadSeekCloser, error) {
		stream, err := open(name)
		if err != nil {
			return nil, err
		}
		reader, ok := stream.(*testkit.ReadStream)
		if !ok {
			return nil, testkit.ErrBoundary
		}
		reader.CloseErr = testkit.ErrBoundary
		return reader, nil
	}
	if _, err := browser.File("z.txt"); err != nil {
		t.Fatal(err)
	}
	if len(diag.Lines) != 1 || diag.Lines[0] != "file close: injected boundary failure" {
		t.Fatalf("close report: %q", diag.Lines)
	}
}

func TestBrowserRawStyleAndSearch(t *testing.T) {
	t.Parallel()

	browser, files, _ := newBrowser(t)
	raw, err := browser.Raw("z.txt")
	if err != nil || raw.Name != "z.txt" || raw.Path != "/workspace/z.txt" {
		t.Fatalf("raw file: %+v %v", raw, err)
	}
	if closeErr := raw.Content.Close(); closeErr != nil {
		t.Fatal(closeErr)
	}
	if _, rawErr := browser.Raw("docs"); kindOf(rawErr) != application.KindNotFound {
		t.Fatalf("raw folder: %v", rawErr)
	}
	files.Open = func(string) (io.ReadSeekCloser, error) { return nil, testkit.ErrBoundary }
	if _, rawErr := browser.Raw("z.txt"); kindOf(rawErr) != application.KindForbidden {
		t.Fatalf("raw open: %v", rawErr)
	}
	if css, cssErr := browser.SyntaxCSS(); cssErr != nil || string(css) != ".chroma{}" {
		t.Fatalf("stylesheet: %q %v", css, cssErr)
	}
	failing, _, _ := newBrowserWith(t, testkit.Renderer{StyleErr: testkit.ErrBoundary})
	if _, cssErr := failing.SyntaxCSS(); kindOf(cssErr) != application.KindInternal {
		t.Fatalf("stylesheet failure: %v", cssErr)
	}
	checkBrowserSearch(t, browser)
}

// checkBrowserSearch checks a query that is too long, an empty query, and a query that matches.
func checkBrowserSearch(t *testing.T, browser *application.Browser) {
	t.Helper()
	if _, searchErr := browser.Search(context.Background(), strings.Repeat("a", search.MaxQueryRunes+1)); kindOf(searchErr) != application.KindInvalid {
		t.Fatalf("long query: %v", searchErr)
	}
	if found, searchErr := browser.Search(context.Background(), ""); searchErr != nil || len(found.Entries) != 0 || found.Incomplete {
		t.Fatalf("empty query: %+v %v", found, searchErr)
	}
	found, err := browser.Search(context.Background(), "a.md")
	if err != nil || len(found.Entries) == 0 || found.Entries[0].Path != "docs/a.md" {
		t.Fatalf("search: %+v %v", found, err)
	}
}

func TestResolvePathRefusesEscapesAndSpecialFiles(t *testing.T) {
	t.Parallel()

	files := testkit.NewFS()
	if _, _, err := application.ResolvePath(files.Paths(), testkit.Root, "../x"); err == nil {
		t.Fatal("parent traversal accepted")
	}
	if _, _, err := application.ResolvePath(files.Paths(), testkit.Root, "missing"); err == nil {
		t.Fatal("missing name accepted")
	}
	files.Eval = func(string) (string, error) { return "/elsewhere/file", nil }
	if _, _, err := application.ResolvePath(files.Paths(), testkit.Root, "z.txt"); err == nil {
		t.Fatal("escaping link accepted")
	}
	files = testkit.NewFS()
	files.Files["pipe"] = fstestPipe()
	if _, _, err := application.ResolvePath(files.Paths(), testkit.Root, "pipe"); err == nil {
		t.Fatal("special file accepted")
	}
	files.Stat = func(string) (fs.FileInfo, error) { return nil, testkit.ErrBoundary }
	if _, _, err := application.ResolvePath(files.Paths(), testkit.Root, "z.txt"); !errors.Is(err, testkit.ErrBoundary) {
		t.Fatalf("stat failure: %v", err)
	}
}
