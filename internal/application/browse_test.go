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
	b, files, _ := newBrowser(t)
	files.Files["dangling"] = &fstestFile
	eval := files.Eval
	files.Eval = func(name string) (string, error) {
		if strings.HasSuffix(name, "dangling") {
			return "", fs.ErrNotExist
		}
		return eval(name)
	}
	tree, err := b.Tree("")
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, entry := range tree.Entries {
		names = append(names, entry.Name)
	}
	got := strings.Join(names, ",")
	want := "assets,docs,find,foo.go,big.txt,example.py,README.md,unknown,x.html,z.txt"
	if got != want {
		t.Fatalf("tree = %s, want %s", got, want)
	}
	if _, err := b.Tree("missing"); kindOf(err) != application.KindNotFound {
		t.Fatalf("missing folder: %v", err)
	}
	if _, err := b.Tree("z.txt"); kindOf(err) != application.KindNotFound {
		t.Fatalf("file as folder: %v", err)
	}
	files.ReadDir = func(string) ([]fs.DirEntry, error) { return nil, testkit.ErrBoundary }
	if _, err := b.Tree(""); kindOf(err) != application.KindForbidden {
		t.Fatalf("unreadable folder: %v", err)
	}
}

func TestBrowserFilePreviewsByKind(t *testing.T) {
	b, files, diag := newBrowserWith(t, testkit.Renderer{Rendered: "<h1>Title</h1>", Highlighted: "<pre>py</pre>"})
	markdown, err := b.File("README.md")
	if err != nil || markdown.Kind != "markdown" || markdown.HTML != "<h1>Title</h1>" || markdown.URL != "api/raw?path=README.md" {
		t.Fatalf("markdown view: %+v %v", markdown, err)
	}
	text, err := b.File("example.py")
	if err != nil || text.Kind != "text" || text.HTML != "<pre>py</pre>" || !strings.Contains(text.Text, "greet") {
		t.Fatalf("text view: %+v %v", text, err)
	}
	big, err := b.File("big.txt")
	if err != nil || big.Text != "" || big.Size != int64(len(files.Files["big.txt"].Data)) {
		t.Fatalf("big view: kind=%s size=%d %v", big.Kind, big.Size, err)
	}
	if _, err := b.File("docs"); kindOf(err) != application.KindNotFound {
		t.Fatalf("folder as file: %v", err)
	}
	open := files.Open
	files.Open = func(string) (io.ReadSeekCloser, error) { return nil, testkit.ErrBoundary }
	if _, err := b.File("z.txt"); kindOf(err) != application.KindForbidden {
		t.Fatalf("unopenable file: %v", err)
	}
	files.Open = func(string) (io.ReadSeekCloser, error) {
		return &testkit.ReadStream{Reader: bytes.NewReader(nil), ReadErr: testkit.ErrBoundary}, nil
	}
	if _, err := b.File("z.txt"); kindOf(err) != application.KindInternal {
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
	if _, err := b.File("z.txt"); err != nil {
		t.Fatal(err)
	}
	if len(diag.Lines) != 1 || diag.Lines[0] != "file close: injected boundary failure" {
		t.Fatalf("close report: %q", diag.Lines)
	}
	failing, _, _ := newBrowserWith(t, testkit.Renderer{MarkdownErr: testkit.ErrBoundary})
	if _, err := failing.File("README.md"); kindOf(err) != application.KindInternal {
		t.Fatalf("render failure: %v", err)
	}
}

func TestBrowserRawStyleAndSearch(t *testing.T) {
	b, files, _ := newBrowser(t)
	raw, err := b.Raw("z.txt")
	if err != nil || raw.Name != "z.txt" || raw.Path != "/workspace/z.txt" {
		t.Fatalf("raw file: %+v %v", raw, err)
	}
	if err := raw.Content.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := b.Raw("docs"); kindOf(err) != application.KindNotFound {
		t.Fatalf("raw folder: %v", err)
	}
	files.Open = func(string) (io.ReadSeekCloser, error) { return nil, testkit.ErrBoundary }
	if _, err := b.Raw("z.txt"); kindOf(err) != application.KindForbidden {
		t.Fatalf("raw open: %v", err)
	}
	if css, err := b.SyntaxCSS(); err != nil || string(css) != ".chroma{}" {
		t.Fatalf("stylesheet: %q %v", css, err)
	}
	failing, _, _ := newBrowserWith(t, testkit.Renderer{StyleErr: testkit.ErrBoundary})
	if _, err := failing.SyntaxCSS(); kindOf(err) != application.KindInternal {
		t.Fatalf("stylesheet failure: %v", err)
	}
	if _, err := b.Search(context.Background(), strings.Repeat("a", search.MaxQueryRunes+1)); kindOf(err) != application.KindInvalid {
		t.Fatalf("long query: %v", err)
	}
	if found, err := b.Search(context.Background(), ""); err != nil || len(found.Entries) != 0 || found.Incomplete {
		t.Fatalf("empty query: %+v %v", found, err)
	}
	found, err := b.Search(context.Background(), "a.md")
	if err != nil || len(found.Entries) == 0 || found.Entries[0].Path != "docs/a.md" {
		t.Fatalf("search: %+v %v", found, err)
	}
}

func TestResolvePathRefusesEscapesAndSpecialFiles(t *testing.T) {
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
	files.Files["pipe"] = &fstestPipe
	if _, _, err := application.ResolvePath(files.Paths(), testkit.Root, "pipe"); err == nil {
		t.Fatal("special file accepted")
	}
	files.Stat = func(string) (fs.FileInfo, error) { return nil, testkit.ErrBoundary }
	if _, _, err := application.ResolvePath(files.Paths(), testkit.Root, "z.txt"); !errors.Is(err, testkit.ErrBoundary) {
		t.Fatalf("stat failure: %v", err)
	}
}
