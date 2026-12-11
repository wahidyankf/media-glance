//go:build integration

package wiring_test

import (
	"bytes"
	"encoding/json"
	"html"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/wahidyankf/media-glance/internal/adapters/out/render"
)

type behaviourRenderFile struct {
	Kind string `json:"kind"`
	HTML string `json:"html"`
	Text string `json:"text"`
}

func behaviourRenderWrite(t *testing.T, view *viewer, name string, content []byte) {
	t.Helper()
	path := filepath.Join(view.root, filepath.FromSlash(name))
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, content, 0o600); err != nil {
		t.Fatal(err)
	}
}

func behaviourRenderFetch(t *testing.T, address, name string) behaviourRenderFile {
	t.Helper()
	status, data := request(t, address+"api/file?path="+url.QueryEscape(name))
	if status != 200 {
		t.Fatalf("%s: status=%d body=%s", name, status, data)
	}
	var result behaviourRenderFile
	if err := json.Unmarshal(data, &result); err != nil {
		t.Fatal(err)
	}
	return result
}

// @scenario specs/behaviours/markdown-and-code.feature: A Markdown file is shown as a rendered document
func TestBehaviourRenderIntegrationMarkdownArrivesRendered(t *testing.T) {
	host := newTestHost(t)
	view, address := fixture(t, host)
	for name, heading := range map[string]string{"notes.md": "Notes heading", "guide.markdown": "Guide heading"} {
		behaviourRenderWrite(t, view, name, []byte("# "+heading+"\n\nBody.\n"))
		got := behaviourRenderFetch(t, address, name)
		if got.Kind != "markdown" || !strings.Contains(got.HTML, "<h1 id=") || strings.Contains(got.HTML, "# "+heading) {
			t.Fatalf("%s: kind=%q html=%s", name, got.Kind, got.HTML)
		}
	}
}

// @scenario specs/behaviours/markdown-and-code.feature: Markdown renders tables task lists strikethrough and heading anchors
func TestBehaviourRenderIntegrationMarkdownElementsArriveRendered(t *testing.T) {
	host := newTestHost(t)
	view, address := fixture(t, host)
	behaviourRenderWrite(t, view, "notes.md", []byte("| Name | Value |\n|---|---|\n| one | 1 |\n\n- [x] shipped\n\n~~struck text~~\n\n## Plan Anchor\n"))
	html := behaviourRenderFetch(t, address, "notes.md").HTML
	for _, want := range []string{"<table>", "<th>Name</th>", `type="checkbox"`, "<del>struck text</del>", `<h2 id="plan-anchor">Plan Anchor</h2>`} {
		if !strings.Contains(html, want) {
			t.Fatalf("missing %q in %s", want, html)
		}
	}
}

// @scenario specs/behaviours/markdown-and-code.feature: A link with a javascript scheme has an empty href
func TestBehaviourRenderIntegrationJavaScriptLinkIsEmpty(t *testing.T) {
	host := newTestHost(t)
	view, address := fixture(t, host)
	behaviourRenderWrite(t, view, "links.md", []byte("[Click](javascript:alert(1))\n"))
	if html := behaviourRenderFetch(t, address, "links.md").HTML; !strings.Contains(html, `<a href="">`) {
		t.Fatalf("link address was kept: %s", html)
	}
}

// @scenario specs/behaviours/markdown-and-code.feature: A local image loads from the workspace relative to its document
func TestBehaviourRenderIntegrationLocalImageIsServedFromWorkspace(t *testing.T) {
	host := newTestHost(t)
	view, address := fixture(t, host)
	png := []byte("\x89PNG\r\n\x1a\nbehaviour-render-logo")
	behaviourRenderWrite(t, view, "img/logo.png", png)
	behaviourRenderWrite(t, view, "docs/guide.md", []byte("![Logo](../img/logo.png)\n"))
	html := behaviourRenderFetch(t, address, "docs/guide.md").HTML
	if !strings.Contains(html, `src="api/raw?path=img%2Flogo.png"`) {
		t.Fatalf("image route not relative to document: %s", html)
	}
	status, data := request(t, address+"api/raw?path="+url.QueryEscape("img/logo.png"))
	if status != 200 || !bytes.Equal(data, png) {
		t.Fatalf("image status=%d body differs from the workspace file", status)
	}
}

// @scenario specs/behaviours/markdown-and-code.feature: Images in a Markdown document load lazily
func TestBehaviourRenderIntegrationImagesAreMarkedLazy(t *testing.T) {
	host := newTestHost(t)
	view, address := fixture(t, host)
	behaviourRenderWrite(t, view, "links.md", []byte("![Remote](https://images.example.org/chart.png)\n"))
	if html := behaviourRenderFetch(t, address, "links.md").HTML; !strings.Contains(html, `loading="lazy"`) {
		t.Fatalf("image is not marked lazy: %s", html)
	}
}

// @scenario specs/behaviours/markdown-and-code.feature: A recognised source file is shown with syntax highlighting
func TestBehaviourRenderIntegrationGoSourceIsHighlighted(t *testing.T) {
	host := newTestHost(t)
	view, address := fixture(t, host)
	behaviourRenderWrite(t, view, "main.go", []byte("package main\n\nfunc h.main() {}\n"))
	got := behaviourRenderFetch(t, address, "main.go")
	if got.Kind != "text" || !strings.Contains(got.HTML, `class="language-Go"`) || !strings.Contains(got.HTML, `<span class="`) {
		t.Fatalf("kind=%q html=%s", got.Kind, got.HTML)
	}
}

// @scenario specs/behaviours/markdown-and-code.feature: Fenced code is highlighted only for a known language
func TestBehaviourRenderIntegrationFenceHighlightFollowsLanguage(t *testing.T) {
	host := newTestHost(t)
	view, address := fixture(t, host)
	behaviourRenderWrite(t, view, "fences.md", []byte("```go\nfunc h.main() {}\n```\n\n```no-such-language\n<safe>\n```\n"))
	html := behaviourRenderFetch(t, address, "fences.md").HTML
	if strings.Count(html, `<pre class="chroma`) != 1 {
		t.Fatalf("want exactly one highlighted block: %s", html)
	}
	if !strings.Contains(html, "<pre><code class=\"language-no-such-language\">&lt;safe&gt;\n</code></pre>") {
		t.Fatalf("unknown language is not plain text: %s", html)
	}
}

// @scenario specs/behaviours/markdown-and-code.feature: Highlighting keeps every character including CRLF line endings
func TestBehaviourRenderIntegrationHighlightKeepsCRLF(t *testing.T) {
	host := newTestHost(t)
	view, address := fixture(t, host)
	source := "package main\r\n\r\nfunc h.main() {\r\n\tprintln(\"hello\")\r\n}\r\n"
	behaviourRenderWrite(t, view, "main.go", []byte(source))
	got := behaviourRenderFetch(t, address, "main.go")
	code := regexp.MustCompile(`(?s)<code\b[^>]*>(.*?)</code>`).FindStringSubmatch(got.HTML)
	if len(code) != 2 {
		t.Fatalf("code element missing: %s", got.HTML)
	}
	visible := regexp.MustCompile(`<[^>]*>`).ReplaceAllString(code[1], "")
	if actual := html.UnescapeString(visible); actual != source {
		t.Fatalf("highlighted text=%q, want %q", actual, source)
	}
}

// @scenario specs/behaviours/markdown-and-code.feature: Source files over the 128 KiB highlighting limit stay plain text
func TestBehaviourRenderIntegrationHighlightLimitOverHTTP(t *testing.T) {
	host := newTestHost(t)
	view, address := fixture(t, host)
	head := "package main\n//"
	exact := head + strings.Repeat("x", render.SyntaxHighlightLimit-len(head)-1) + "\n"
	behaviourRenderWrite(t, view, "exact.go", []byte(exact))
	behaviourRenderWrite(t, view, "over.go", []byte(exact+"x"))
	if got := behaviourRenderFetch(t, address, "exact.go"); got.HTML == "" {
		t.Fatal("file of exactly 128 KiB was not highlighted")
	}
	if got := behaviourRenderFetch(t, address, "over.go"); got.HTML != "" {
		t.Fatal("file of 128 KiB plus one byte was highlighted")
	}
}

// @scenario specs/behaviours/markdown-and-code.feature: Later fenced code stays plain once the document budget is used up
func TestBehaviourRenderIntegrationLaterFenceIsPlain(t *testing.T) {
	host := newTestHost(t)
	view, address := fixture(t, host)
	first := strings.Repeat("a", 120*1024)
	second := strings.Repeat("b", 16*1024)
	behaviourRenderWrite(t, view, "budget.md", []byte("```go\n"+first+"\n```\n\n```go\n"+second+"\n```\n"))
	html := behaviourRenderFetch(t, address, "budget.md").HTML
	if count := strings.Count(html, `<pre class="chroma`); count != 1 {
		t.Fatalf("highlighted %d fences, want only the first", count)
	}
}

// @scenario specs/behaviours/mermaid.feature: Dollar sign math in ordinary Markdown is shown as written
func TestBehaviourRenderIntegrationDollarMathIsText(t *testing.T) {
	host := newTestHost(t)
	view, address := fixture(t, host)
	behaviourRenderWrite(t, view, "math.md", []byte("Formula $x^2$ here.\n"))
	html := behaviourRenderFetch(t, address, "math.md").HTML
	if !strings.Contains(html, "$x^2$") || strings.Contains(html, "<math") {
		t.Fatalf("dollar math was altered: %s", html)
	}
}
