package render

import (
	"bytes"
	"fmt"
	"html"
	"io"
	"path/filepath"
	"strings"
	"unicode/utf8"

	"github.com/alecthomas/chroma/v2"
	chromaHTML "github.com/alecthomas/chroma/v2/formatters/html"
	"github.com/alecthomas/chroma/v2/lexers"
	"github.com/alecthomas/chroma/v2/styles"
)

// SyntaxHighlightLimit is the largest source, in bytes, that is highlighted; a larger one is shown as plain text.
const SyntaxHighlightLimit = 128 * 1024

// syntaxFormatter returns the class-based HTML formatter, without a surrounding pre element or CSS comments.
func syntaxFormatter() *chromaHTML.Formatter {
	return chromaHTML.New(
		chromaHTML.WithClasses(true),
		chromaHTML.WithModeClasses(true),
		chromaHTML.PreventSurroundingPre(true),
		chromaHTML.WithCSSComments(false),
	)
}

// HighlightFile returns class-based HTML when Chroma recognizes the filename.
func HighlightFile(name string, source []byte) (string, bool) {
	if len(source) > SyntaxHighlightLimit {
		return "", false
	}
	return highlightHTML(name, "", source)
}

func highlightHTML(name, language string, source []byte) (string, bool) {
	return highlightHTMLWith(name, language, source, chroma.Tokenise, syntaxFormatter().Format)
}

// lowerExtension returns name with its extension in lower case, so a file named for example MAIN.GO matches.
func lowerExtension(name string) string {
	if extension := filepath.Ext(name); extension != "" {
		return strings.TrimSuffix(name, extension) + strings.ToLower(extension)
	}
	return name
}

// preserves reports whether the tokens spell out the source exactly.
func preserves(tokens []chroma.Token, source []byte) bool {
	var original strings.Builder
	for _, token := range tokens {
		original.WriteString(token.Value)
	}
	return original.String() == string(source)
}

func highlightHTMLWith(
	name, language string,
	source []byte,
	tokenise func(chroma.Lexer, *chroma.TokeniseOptions, string) ([]chroma.Token, error),
	format func(io.Writer, *chroma.Style, chroma.Iterator) error,
) (string, bool) {
	if len(source) > SyntaxHighlightLimit || !utf8.Valid(source) {
		return "", false
	}
	var lexer chroma.Lexer
	if trimmed := strings.TrimSpace(language); trimmed != "" {
		lexer = lexers.Get(trimmed)
	} else {
		lexer = lexers.Match(lowerExtension(name))
	}
	if lexer == nil || lexer.Config().Name == "fallback" {
		return "", false
	}
	tokens, err := tokenise(lexer, &chroma.TokeniseOptions{State: "root", EnsureLF: false}, string(source))
	if err != nil {
		return "", false
	}
	if !preserves(tokens, source) {
		return "", false
	}
	style := styles.GetForMode("github", chroma.Light)
	var highlighted bytes.Buffer
	if err := format(&highlighted, style, chroma.Literator(tokens...)); err != nil {
		return "", false
	}
	formatted := strings.ReplaceAll(highlighted.String(), "\r", "&#13;")
	return fmt.Sprintf(
		`<pre class="chroma %s"><code class="language-%s">%s</code></pre>`,
		style.Mode().String(), html.EscapeString(lexer.Config().Name), formatted,
	), true
}

// SyntaxCSS returns the bundled Chroma token rules for both viewer themes.
func SyntaxCSS() ([]byte, error) {
	return syntaxCSS(syntaxFormatter().WriteCSS)
}

func syntaxCSS(writeCSS func(io.Writer, *chroma.Style) error) ([]byte, error) {
	var output bytes.Buffer
	for _, mode := range []chroma.Mode{chroma.Light, chroma.Dark} {
		style := styles.GetForMode("github", mode)
		if err := writeCSS(&output, style); err != nil {
			return nil, err
		}
	}
	css := strings.ReplaceAll(output.String(), ".chroma.light", `:root[data-theme="light"] .chroma`)
	css = strings.ReplaceAll(css, ".chroma.dark", `:root[data-theme="dark"] .chroma`)
	return []byte(css), nil
}
