package render_test

import (
	"strings"
	"testing"

	"github.com/wahidyankf/media-glance/internal/adapters/out/render"
)

func TestRendererForwardsToTheRenderFunctions(t *testing.T) {
	t.Parallel()
	renderer := render.New()
	html, assets, err := renderer.Markdown([]byte("# Title\n![a](img/a.png)\n"), "README.md")
	if err != nil || !strings.Contains(html, "<h1") || len(assets) != 1 || assets[0] != "img/a.png" {
		t.Fatal(html, assets, err)
	}
	if got, ok := renderer.Highlight("main.go", []byte("package main\n")); !ok || !strings.Contains(got, "chroma") {
		t.Fatal(got)
	}
	if css, err := renderer.StyleSheet(); err != nil || !strings.Contains(string(css), ".chroma") {
		t.Fatal(err)
	}
}
