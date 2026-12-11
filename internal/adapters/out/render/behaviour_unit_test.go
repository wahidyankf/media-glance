package render_test

import (
	"html"
	"net/url"
	"regexp"
	"strings"
	"testing"

	"github.com/wahidyankf/media-glance/internal/adapters/out/render"

	"github.com/wahidyankf/media-glance/internal/domain/preview"
)

// @scenario specs/behaviours/markdown-and-code.feature: A Markdown file is shown as a rendered document
func TestBehaviourRenderMarkdownFileIsRenderedNotRaw(t *testing.T) {
	t.Parallel()

	source := []byte("# Notes heading\n\nBody with **bold** text.\n")
	for _, name := range []string{"notes.md", "guide.markdown"} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			if kind := preview.Kind(name, source, int64(len(source))); kind != "markdown" {
				t.Fatalf("kind=%q, want markdown", kind)
			}
			result, _, err := render.Markdown(source, name)
			if err != nil {
				t.Fatal(err)
			}
			if !strings.Contains(result, `<h1 id="notes-heading">Notes heading</h1>`) || !strings.Contains(result, "<strong>bold</strong>") {
				t.Fatalf("document is not rendered: %s", result)
			}
			if strings.Contains(result, "# Notes heading") || strings.Contains(result, "**bold**") {
				t.Fatalf("raw Markdown reached the document: %s", result)
			}
		})
	}
}

// @scenario specs/behaviours/markdown-and-code.feature: Markdown renders tables task lists strikethrough and heading anchors
func TestBehaviourRenderMarkdownElements(t *testing.T) {
	t.Parallel()

	for _, row := range []struct {
		name, source string
		wants        []string
	}{
		{"pipe table", "| Name | Value |\n|---|---|\n| one | 1 |\n", []string{"<table>", "<thead>", "<th>Name</th>"}},
		{"task item", "- [x] shipped\n", []string{`type="checkbox"`, "checked"}},
		{"strikethrough", "~~struck text~~\n", []string{"<del>struck text</del>"}},
		{"heading", "## Plan Anchor\n", []string{`<h2 id="plan-anchor">Plan Anchor</h2>`}},
	} {
		t.Run(row.name, func(t *testing.T) {
			t.Parallel()

			result, _, err := render.Markdown([]byte(row.source), "notes.md")
			if err != nil {
				t.Fatal(err)
			}
			for _, want := range row.wants {
				if !strings.Contains(result, want) {
					t.Fatalf("missing %q in %s", want, result)
				}
			}
		})
	}
}

// @scenario specs/behaviours/markdown-and-code.feature: A local link resolves from its document or from the workspace root
func TestBehaviourRenderLocalLinkResolvesFromDocumentOrRoot(t *testing.T) {
	t.Parallel()

	for _, row := range []struct{ link, target string }{{"../plan.md", "plan.md"}, {"/notes/todo.md", "notes/todo.md"}} {
		result, _, err := render.Markdown([]byte("[Target]("+row.link+")\n"), "docs/guide.md")
		if err != nil {
			t.Fatal(err)
		}
		if want := `data-file="` + row.target + `"`; !strings.Contains(result, want) {
			t.Fatalf("link %s: missing %s in %s", row.link, want, result)
		}
		if want := `href="?file=` + url.QueryEscape(row.target) + `"`; !strings.Contains(result, want) {
			t.Fatalf("link %s: missing %s in %s", row.link, want, result)
		}
	}
}

// @scenario specs/behaviours/markdown-and-code.feature: A link with a javascript scheme has an empty href
func TestBehaviourRenderJavaScriptLinkHasEmptyHref(t *testing.T) {
	t.Parallel()

	result, _, err := render.Markdown([]byte("[Click](javascript:alert(1))\n"), "docs/guide.md")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(result, `<a href="">`) || strings.Contains(result, "javascript:") {
		t.Fatalf("javascript link kept an address: %s", result)
	}
}

// @scenario specs/behaviours/markdown-and-code.feature: A local image loads from the workspace relative to its document
func TestBehaviourRenderLocalImageUsesRawRouteFromDocument(t *testing.T) {
	t.Parallel()

	result, assets, err := render.Markdown([]byte("![Logo](../img/logo.png)\n"), "docs/guide.md")
	if err != nil {
		t.Fatal(err)
	}
	if want := `src="api/raw?path=img%2Flogo.png"`; !strings.Contains(result, want) {
		t.Fatalf("missing %s in %s", want, result)
	}
	if len(assets) != 1 || assets[0] != "img/logo.png" {
		t.Fatalf("assets=%v, want the workspace file img/logo.png", assets)
	}
}

// @scenario specs/behaviours/markdown-and-code.feature: A remote image loads from its own host
func TestBehaviourRenderRemoteImageKeepsItsHost(t *testing.T) {
	t.Parallel()

	result, assets, err := render.Markdown([]byte("![Chart](https://images.example.org/chart.png)\n"), "docs/guide.md")
	if err != nil {
		t.Fatal(err)
	}
	if want := `src="https://images.example.org/chart.png"`; !strings.Contains(result, want) {
		t.Fatalf("missing %s in %s", want, result)
	}
	if len(assets) != 0 {
		t.Fatalf("remote image was treated as a workspace asset: %v", assets)
	}
}

// @scenario specs/behaviours/markdown-and-code.feature: Images in a Markdown document load lazily
func TestBehaviourRenderImagesCarryLazyLoading(t *testing.T) {
	t.Parallel()

	for _, source := range []string{"![Local](../img/logo.png)\n", "![Remote](https://images.example.org/chart.png)\n"} {
		result, _, err := render.Markdown([]byte(source), "docs/guide.md")
		if err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(result, `loading="lazy"`) {
			t.Fatalf("image is not marked lazy: %s", result)
		}
	}
}

// @scenario specs/behaviours/markdown-and-code.feature: A recognised source file is shown with syntax highlighting
func TestBehaviourRenderGoSourceIsHighlightedAsGo(t *testing.T) {
	t.Parallel()

	source := []byte("package main\n\nfunc main() {\n\tprintln(\"hello\")\n}\n")
	got, ok := render.HighlightFile("main.go", source)
	if !ok || !strings.Contains(got, `class="language-Go"`) || !strings.Contains(got, `<span class="`) {
		t.Fatalf("main.go was not highlighted as Go: ok=%t %s", ok, got)
	}
}

// @scenario specs/behaviours/markdown-and-code.feature: Highlighting keeps every character including CRLF line endings
func TestBehaviourRenderHighlightKeepsCRLFCharacters(t *testing.T) {
	t.Parallel()

	source := "package main\r\n\r\nfunc main() {\r\n\tprintln(\"hello\")\r\n}\r\n"
	got, ok := render.HighlightFile("main.go", []byte(source))
	if !ok {
		t.Fatal("CRLF Go source was not highlighted")
	}
	code := regexp.MustCompile(`(?s)<code\b[^>]*>(.*?)</code>`).FindStringSubmatch(got)
	if len(code) != 2 {
		t.Fatalf("code element missing: %s", got)
	}
	visible := regexp.MustCompile(`<[^>]*>`).ReplaceAllString(code[1], "")
	if actual := html.UnescapeString(visible); actual != source {
		t.Fatalf("highlighted text=%q, want %q", actual, source)
	}
}

// @scenario specs/behaviours/markdown-and-code.feature: Source files over the 128 KiB highlighting limit stay plain text
func TestBehaviourRenderHighlightLimitIsExactly128KiB(t *testing.T) {
	t.Parallel()

	head := "package main\n//"
	exact := []byte(head + strings.Repeat("x", render.SyntaxHighlightLimit-len(head)-1) + "\n")
	if len(exact) != render.SyntaxHighlightLimit {
		t.Fatalf("fixture is %d bytes, want %d", len(exact), render.SyntaxHighlightLimit)
	}
	if got, ok := render.HighlightFile("exact.go", exact); !ok || !strings.Contains(got, `<pre class="chroma`) {
		t.Fatalf("file of exactly 128 KiB was not highlighted: ok=%t", ok)
	}
	over := append(append([]byte{}, exact...), 'x')
	if got, ok := render.HighlightFile("over.go", over); ok || got != "" {
		t.Fatalf("file of 128 KiB plus one byte was highlighted: ok=%t", ok)
	}
}

// @scenario specs/behaviours/markdown-and-code.feature: A source file that is not valid UTF-8 is offered only as a download
func TestBehaviourRenderInvalidUTF8SourceIsDownloadOnly(t *testing.T) {
	t.Parallel()

	content := []byte("package main\n\xff\xfe\n")
	if kind := preview.Kind("broken.go", content, int64(len(content))); kind != "download" {
		t.Fatalf("kind=%q, want download", kind)
	}
	if got, ok := render.HighlightFile("broken.go", content); ok || got != "" {
		t.Fatalf("invalid UTF-8 was highlighted: %s", got)
	}
}

// @scenario specs/behaviours/markdown-and-code.feature: Later fenced code stays plain once the document budget is used up
func TestBehaviourRenderLaterFenceStaysPlainAfterBudget(t *testing.T) {
	t.Parallel()

	first := strings.Repeat("a", 120*1024)
	second := strings.Repeat("b", 16*1024)
	source := "```go\n" + first + "\n```\n\n```go\n" + second + "\n```\n"
	result, _, err := render.Markdown([]byte(source), "example.md")
	if err != nil {
		t.Fatal(err)
	}
	if count := strings.Count(result, `<pre class="chroma`); count != 1 {
		t.Fatalf("highlighted %d fences, want only the first", count)
	}
	if want := "<pre><code class=\"language-go\">" + second + "\n</code></pre>"; !strings.Contains(result, want) {
		t.Fatalf("second fence is not plain text")
	}
}

// @scenario specs/behaviours/mermaid.feature: Dollar sign math in ordinary Markdown is shown as written
func TestBehaviourRenderDollarMathIsPlainText(t *testing.T) {
	t.Parallel()

	result, _, err := render.Markdown([]byte("Formula $x^2$ here.\n"), "math.md")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(result, "$x^2$") || strings.Contains(result, "<math") || strings.Contains(result, "katex") {
		t.Fatalf("dollar math was altered: %s", result)
	}
}
