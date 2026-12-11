package httpapi

import (
	"io/fs"
	"net/http"
	"path/filepath"
	"strings"
)

// frontendFile reports whether a route names a frontend file served from the embedded assets.
func frontendFile(route string) bool {
	switch route {
	case "app.js", "file-history.js", "finder.js", "media.js", "sidebar-width.js", "start.js", "style.css", "favicon.svg",
		"fonts/SourceSerif4-Regular.ttf.woff2", "fonts/SourceSerif4-Bold.ttf.woff2",
		"fonts/SourceSerif4-It.ttf.woff2", "fonts/SourceSerif4-BoldIt.ttf.woff2",
		"fonts/SourceSans3VF-Upright.otf.woff2", "fonts/SourceCodePro-Regular.ttf.woff2",
		"fonts/STIXTwoMath-Regular.woff2":
		return true
	default:
		return false
	}
}

const (
	vendorPrefix  = "vendor/"
	mermaidEntry  = "mermaid.esm.min.mjs"
	mermaidChunks = "chunks/mermaid.esm.min/"
	katexChunk    = mermaidChunks + "katex-C5OPUE3Q.mjs"
)

// asset serves the frontend shell, its listed files, and the allowed vendor modules.
func (h *Handler) asset(w http.ResponseWriter, r *http.Request, route string) {
	switch {
	case route == "" || route == "index.html":
		h.serveEmbedded(w, r, "index.html")
	case frontendFile(route):
		h.serveEmbedded(w, r, route)
	case strings.HasPrefix(route, vendorPrefix):
		h.vendor(w, r, strings.TrimPrefix(route, vendorPrefix))
	default:
		http.NotFound(w, r)
	}
}

// vendor exposes only the minified ESM graph of the diagram renderer; other upstream builds embed an old KaTeX.
func (h *Handler) vendor(w http.ResponseWriter, r *http.Request, name string) {
	if name != mermaidEntry && !allowedChunk(name) {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "text/javascript")
	h.serveEmbedded(w, r, vendorPrefix+name)
}

func allowedChunk(name string) bool {
	if !strings.HasPrefix(name, mermaidChunks) {
		return false
	}
	chunk := strings.TrimPrefix(name, mermaidChunks)
	if chunk != filepath.Base(chunk) || !strings.HasSuffix(chunk, ".mjs") {
		return false
	}
	return !strings.HasPrefix(chunk, "katex-") || name == katexChunk
}

// serveEmbedded answers with one embedded frontend file and the content type of its extension.
func (h *Handler) serveEmbedded(w http.ResponseWriter, r *http.Request, name string) {
	data, err := fs.ReadFile(h.opts.Assets, name)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", h.opts.MimeType(filepath.Ext(name)))
	// The bytes are an embedded frontend file chosen from a fixed list, not request input.
	if _, err := w.Write(data); err != nil { //nolint:gosec // G705: embedded asset bytes, not request data
		h.opts.Diag.Report("frontend write", err)
	}
}
