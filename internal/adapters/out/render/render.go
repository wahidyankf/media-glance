// Package render turns workspace content into inert HTML: Markdown through Goldmark and source code through Chroma.
package render

import (
	"bytes"
	"errors"
	"fmt"
	"html"
	"net/url"
	"path"
	"strings"

	"github.com/yuin/goldmark"
	"github.com/yuin/goldmark/ast"
	"github.com/yuin/goldmark/extension"
	"github.com/yuin/goldmark/parser"
	"github.com/yuin/goldmark/renderer"
	"github.com/yuin/goldmark/util"
)

// These report a node of an unexpected type, which the registered node kinds rule out.
var (
	errUnexpectedLink  = errors.New("unexpected link node")
	errUnexpectedImage = errors.New("unexpected image node")
	errUnexpectedFence = errors.New("unexpected fence node")
)

// rendererPriority places the media renderer ahead of Goldmark's default HTML renderer, which uses 1000.
const rendererPriority = 100

type mediaRenderer struct {
	document     string
	assets       []string
	syntaxBudget int
}

func localTarget(document, destination string) (string, string) {
	parsed, err := url.Parse(destination)
	if err != nil {
		return "", ""
	}
	if parsed.Scheme != "" {
		if parsed.Scheme == "https" || parsed.Scheme == "http" || parsed.Scheme == "mailto" {
			return destination, ""
		}
		return "", ""
	}
	if parsed.Host != "" {
		return "", ""
	}
	if parsed.Path == "" {
		return "#" + parsed.Fragment, ""
	}
	return workspaceTarget(document, parsed.Path)
}

// workspaceTarget resolves a link path against the document, or against the workspace root when it starts with a
// slash, and refuses one that climbs out of the workspace.
func workspaceTarget(document, linkPath string) (string, string) {
	var target string
	if after, ok := strings.CutPrefix(linkPath, "/"); ok {
		target = path.Clean(after)
	} else {
		target = path.Clean(path.Join(path.Dir(document), linkPath))
	}
	if target == ".." || strings.HasPrefix(target, "../") {
		return "", ""
	}
	return target, target
}

func (m *mediaRenderer) RegisterFuncs(reg renderer.NodeRendererFuncRegisterer) {
	reg.Register(ast.KindLink, m.link)
	reg.Register(ast.KindImage, m.image)
	reg.Register(ast.KindFencedCodeBlock, m.fence)
	reg.Register(ast.KindRawHTML, m.rawHTML)
	reg.Register(ast.KindHTMLBlock, m.rawHTML)
}

func (m *mediaRenderer) link(writer util.BufWriter, _ []byte, node ast.Node, entering bool) (ast.WalkStatus, error) {
	if !entering {
		return ast.WalkContinue, writeHTML(writer, "</a>", "link end")
	}
	link, ok := node.(*ast.Link)
	if !ok {
		return ast.WalkStop, errUnexpectedLink
	}
	destination, target := localTarget(m.document, string(link.Destination))
	href := destination
	attr := ""
	if target != "" {
		parsed, err := url.Parse(string(link.Destination))
		if err != nil {
			return ast.WalkStop, fmt.Errorf("parse link destination: %w", err)
		}
		href = "?file=" + url.QueryEscape(target)
		if parsed.Fragment != "" {
			href += "#" + url.PathEscape(parsed.Fragment)
		}
		attr = " data-file=\"" + html.EscapeString(target) + "\""
	}
	return ast.WalkContinue, writeHTML(writer, "<a href=\""+html.EscapeString(href)+"\""+attr+"> ", "link")
}

func (m *mediaRenderer) image(writer util.BufWriter, source []byte, node ast.Node, entering bool) (ast.WalkStatus, error) {
	if !entering {
		return ast.WalkContinue, nil
	}
	imageNode, ok := node.(*ast.Image)
	if !ok {
		return ast.WalkStop, errUnexpectedImage
	}
	destination, target := localTarget(m.document, string(imageNode.Destination))
	if target != "" {
		m.assets = append(m.assets, target)
		destination = "api/raw?path=" + url.QueryEscape(target)
	}
	var alt bytes.Buffer
	if err := ast.Walk(imageNode, func(child ast.Node, entering bool) (ast.WalkStatus, error) {
		if text, ok := child.(*ast.Text); ok && entering {
			alt.Write(text.Value(source))
		}
		return ast.WalkContinue, nil
	}); err != nil {
		return ast.WalkStop, fmt.Errorf("read image text: %w", err)
	}
	image := "<img src=\"" + html.EscapeString(destination) + "\" alt=\"" + html.EscapeString(alt.String()) + "\" loading=\"lazy\">"
	return ast.WalkSkipChildren, writeHTML(writer, image, "image")
}

func (m *mediaRenderer) fence(writer util.BufWriter, source []byte, node ast.Node, entering bool) (ast.WalkStatus, error) {
	if !entering {
		return ast.WalkContinue, nil
	}
	block, ok := node.(*ast.FencedCodeBlock)
	if !ok {
		return ast.WalkStop, errUnexpectedFence
	}
	var content bytes.Buffer
	for i := range block.Lines().Len() {
		line := block.Lines().At(i)
		content.Write(line.Value(source))
	}
	language := string(block.Language(source))
	opening := "<pre><code class=\"language-" + html.EscapeString(language) + "\">"
	closing := "</code></pre>"
	if language == "mermaid" {
		opening = "<div class=\"mermaid\" data-diagram=\"" + html.EscapeString(content.String()) + "\"><pre>"
		closing = "</pre></div>"
	} else if content.Len() <= m.syntaxBudget {
		m.syntaxBudget -= content.Len()
		if highlighted, ok := highlightHTML("", language, content.Bytes()); ok {
			return ast.WalkSkipChildren, writeHTML(writer, highlighted, "highlighted fence")
		}
	}
	escapedContent := html.EscapeString(content.String())
	if language != "mermaid" {
		escapedContent = strings.ReplaceAll(escapedContent, "\r", "&#13;")
	}
	return ast.WalkSkipChildren, writeHTML(writer, opening+escapedContent+closing, "fence")
}

func (m *mediaRenderer) rawHTML(writer util.BufWriter, source []byte, node ast.Node, entering bool) (ast.WalkStatus, error) {
	if !entering {
		return ast.WalkContinue, nil
	}
	var content bytes.Buffer
	if raw, ok := node.(*ast.RawHTML); ok {
		for i := range raw.Segments.Len() {
			segment := raw.Segments.At(i)
			content.Write(segment.Value(source))
		}
	}
	if block, ok := node.(*ast.HTMLBlock); ok {
		for i := range block.Lines().Len() {
			segment := block.Lines().At(i)
			content.Write(segment.Value(source))
		}
		if block.HasClosure() {
			content.Write(block.ClosureLine.Value(source))
		}
	}
	return ast.WalkSkipChildren, writeHTML(writer, html.EscapeString(content.String()), "raw HTML")
}

// writeHTML writes one rendered piece of a document; what names the piece in an error.
func writeHTML(w util.BufWriter, piece, what string) error {
	if _, err := w.WriteString(piece); err != nil {
		return fmt.Errorf("write %s: %w", what, err)
	}
	return nil
}

// Markdown renders inert document HTML and returns referenced workspace assets.
func Markdown(source []byte, document string) (string, []string, error) {
	media := &mediaRenderer{document: document, syntaxBudget: SyntaxHighlightLimit}
	markdown := goldmark.New(goldmark.WithExtensions(extension.Table, extension.Strikethrough, extension.TaskList), goldmark.WithParserOptions(parser.WithAutoHeadingID()), goldmark.WithRendererOptions(renderer.WithNodeRenderers(util.Prioritized(media, rendererPriority))))
	var output bytes.Buffer
	if err := markdown.Convert(source, &output); err != nil {
		return "", nil, fmt.Errorf("convert markdown: %w", err)
	}
	return output.String(), media.assets, nil
}

// Renderer is the application's Renderer port over this package's functions.
type Renderer struct{}

// New returns a renderer.
func New() Renderer { return Renderer{} }

// Markdown renders a document and returns the workspace assets it references.
func (Renderer) Markdown(source []byte, document string) (string, []string, error) {
	return Markdown(source, document)
}

// Highlight returns class-based HTML for a recognised source file.
func (Renderer) Highlight(name string, source []byte) (string, bool) {
	return HighlightFile(name, source)
}

// StyleSheet returns the token rules for both viewer themes.
func (Renderer) StyleSheet() ([]byte, error) { return SyntaxCSS() }
