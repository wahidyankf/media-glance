package wiring_test

import (
	"io/fs"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/wahidyankf/media-glance/web"
)

// behaviourAssetsCSS returns the stylesheet the binary embeds; the embed.FS is read in memory.
func behaviourAssetsCSS(t *testing.T) string {
	t.Helper()
	data, err := fs.ReadFile(web.Assets(), "style.css")
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

// behaviourAssetsBlock returns the text inside the first rule whose header matches the pattern.
// The pattern ends with the opening brace, and nested braces are counted.
func behaviourAssetsBlock(t *testing.T, css, header string) string {
	t.Helper()
	loc := regexp.MustCompile(header).FindStringIndex(css)
	if loc == nil {
		t.Fatalf("stylesheet has no rule matching %s", header)
	}
	depth := 1
	for index := loc[1]; index < len(css); index++ {
		switch css[index] {
		case '{':
			depth++
		case '}':
			depth--
			if depth == 0 {
				return css[loc[1]:index]
			}
		}
	}
	t.Fatalf("rule matching %s is not closed", header)
	return ""
}

// behaviourAssetsValue returns the one value that a rule block declares for a property.
func behaviourAssetsValue(t *testing.T, block, property string) string {
	t.Helper()
	pattern := regexp.MustCompile(`(?m)^\s*` + regexp.QuoteMeta(property) + `:\s*([^;]+);`)
	matches := pattern.FindAllStringSubmatch(block, -1)
	if len(matches) != 1 {
		t.Fatalf("%s is declared %d times in the rule, want once", property, len(matches))
	}
	return strings.TrimSpace(matches[0][1])
}

// behaviourAssetsPixels converts a rem length to pixels at the 16 pixel root font size the scenarios state.
func behaviourAssetsPixels(t *testing.T, length string) float64 {
	t.Helper()
	number, ok := strings.CutSuffix(length, "rem")
	if !ok {
		t.Fatalf("%s is not a rem length", length)
	}
	value, err := strconv.ParseFloat(number, 64)
	if err != nil {
		t.Fatal(err)
	}
	return value * 16
}

// behaviourAssetsHighlightColours returns the text colours that the Chroma rules scoped to one theme declare.
func behaviourAssetsHighlightColours(t *testing.T, css, theme string) []string {
	t.Helper()
	rules := regexp.MustCompile(`:root\[data-theme="`+theme+`"\] \.chroma[^{]*\{([^}]*)\}`).FindAllStringSubmatch(css, -1)
	colour := regexp.MustCompile(`(?:^|[\s;{])color:\s*(#[0-9a-fA-F]{3,8})`)
	var colours []string
	for _, rule := range rules {
		for _, match := range colour.FindAllStringSubmatch(rule[1], -1) {
			colours = append(colours, match[1])
		}
	}
	if len(colours) == 0 {
		t.Fatalf("stylesheet has no %s highlight colours", theme)
	}
	return colours
}

// @scenario specs/behaviours/explorer-sidebar.feature: The default sidebar width is 17rem and 11rem in a window 700 pixels wide or narrower
func TestBehaviourAssetsDefaultSidebarWidthIsSeventeenRemAndElevenRemInNarrowWindows(t *testing.T) {
	t.Parallel()

	css := behaviourAssetsCSS(t)
	wide := behaviourAssetsValue(t, behaviourAssetsBlock(t, css, `(?m)^\.layout \{`), "--sidebar-width")
	narrowMedia := behaviourAssetsBlock(t, css, `(?m)^@media \(max-width: 700px\) \{`)
	narrow := behaviourAssetsValue(t, behaviourAssetsBlock(t, narrowMedia, `\.layout \{`), "--sidebar-width")
	for _, row := range []struct {
		window int
		want   float64
	}{{1200, 272}, {701, 272}, {700, 176}} {
		// A max-width: 700px query applies at 700 pixels and narrower, and not above.
		width := wide
		if row.window <= 700 {
			width = narrow
		}
		if got := behaviourAssetsPixels(t, width); got != row.want {
			t.Fatalf("window %d: sidebar %s is %.0f pixels, want %.0f", row.window, width, got, row.want)
		}
	}
}

// @scenario specs/behaviours/viewer-shell.feature: The viewer loads its four font families from its own address
func TestBehaviourAssetsFontFacesAreServedByTheViewer(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	css := behaviourAssetsCSS(t)
	family := regexp.MustCompile(`font-family:\s*"([^"]+)"`)
	source := regexp.MustCompile(`url\("([^"]+)"\)`)
	families := map[string]bool{}
	view := unitViewer(t, host)
	for _, face := range regexp.MustCompile(`(?s)@font-face \{(.*?)\}`).FindAllStringSubmatch(css, -1) {
		name := family.FindStringSubmatch(face[1])
		src := source.FindStringSubmatch(face[1])
		if name == nil || src == nil {
			t.Fatalf("font face lacks a family or a source: %s", face[1])
		}
		if strings.Contains(src[1], ":") || strings.HasPrefix(src[1], "/") {
			t.Fatalf("font %s is not loaded from the viewer's own address", src[1])
		}
		families[name[1]] = true
		w := unitResponse(t, view, "GET", src[1], 200)
		if got := w.Header().Get("Content-Type"); got != "font/woff2" {
			t.Fatalf("%s content type %q, want font/woff2", src[1], got)
		}
		if w.Body.Len() == 0 {
			t.Fatalf("%s has an empty body", src[1])
		}
	}
	for _, want := range []string{"Source Serif 4", "Source Sans 3", "Source Code Pro", "STIX Two Math"} {
		if !families[want] {
			t.Fatalf("no font face declares %q", want)
		}
	}
}

// @scenario specs/behaviours/viewer-shell.feature: The document column stops at 123 characters without changing text size
func TestBehaviourAssetsDocumentColumnStopsAt123CharactersWithoutChangingTextSize(t *testing.T) {
	t.Parallel()

	css := behaviourAssetsCSS(t)
	column := behaviourAssetsBlock(t, css, `(?m)^\.document \{`)
	if got := behaviourAssetsValue(t, column, "max-width"); got != "123ch" {
		t.Fatalf("document column max-width is %s, want 123ch", got)
	}
	narrow := behaviourAssetsBlock(t, css, `(?m)^@media \(max-width: 700px\) \{`)
	textSize := regexp.MustCompile(`(?m)^\s*font(-size)?:`)
	for name, block := range map[string]string{"the document column": column, "the narrow-window rules": narrow} {
		if textSize.MatchString(block) {
			t.Fatalf("%s sets a font size, so the text size would differ between windows", name)
		}
	}
}

// @scenario specs/behaviours/theme.feature: Images keep their own colours after a theme switch
func TestBehaviourAssetsImagesAreNotInvertedOrRecoloured(t *testing.T) {
	t.Parallel()

	css := behaviourAssetsCSS(t)
	for _, property := range []string{"filter", "invert(", "mix-blend-mode", "backdrop-filter"} {
		if strings.Contains(css, property) {
			t.Fatalf("stylesheet uses %s, which would change the colours of an image", property)
		}
	}
	images := behaviourAssetsBlock(t, css, `(?m)^img,\nvideo \{`)
	if regexp.MustCompile(`(?m)^\s*(color|background|filter):`).MatchString(images) {
		t.Fatal("the image rule sets a colour")
	}
}

// @scenario specs/behaviours/theme.feature: Syntax highlight colours switch with the theme
func TestBehaviourAssetsSyntaxHighlightColoursSwitchToTheDarkSet(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	css := unitResponse(t, view, "GET", "syntax.css", 200).Body.String()
	if slices.Equal(behaviourAssetsHighlightColours(t, css, "light"), behaviourAssetsHighlightColours(t, css, "dark")) {
		t.Fatal("dark mode highlight colours are the same as the light mode colours")
	}
}
