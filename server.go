package main

import (
	"embed"
	"encoding/json"
	"mime"
	"net/http"
	"path/filepath"
	"strings"
	"time"

	"github.com/wahidyankf/media-glance/internal/adapters/out/render"
	"github.com/wahidyankf/media-glance/internal/application"
	"github.com/wahidyankf/media-glance/internal/domain/registry"
)

//go:embed web/*
var frontend embed.FS

type viewer struct {
	root    string
	files   workspaceFiles
	record  registryRecord
	stop    func()
	session *application.Session
}

// browser returns the session's browser, or one over the viewer's workspace and the host's ports.
func (v *viewer) browser() *application.Browser {
	if v.session != nil {
		return v.session.Browser
	}
	return application.NewBrowser(v.root, v.files, browseDeps())
}

// statusOf maps a use case failure kind to its HTTP status.
func statusOf(kind application.Kind) int {
	switch kind {
	case application.KindInvalid:
		return http.StatusBadRequest
	case application.KindForbidden:
		return http.StatusForbidden
	case application.KindNotFound:
		return http.StatusNotFound
	case application.KindUnavailable:
		return http.StatusServiceUnavailable
	default:
		return http.StatusInternalServerError
	}
}

// writeFailure answers with the public text and status of a use case failure.
func writeFailure(w http.ResponseWriter, err error) {
	kind, text := application.KindOf(err)
	http.Error(w, text, statusOf(kind))
}

func (v *viewer) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https: http:; font-src 'self'; connect-src 'self'; frame-src 'self'; media-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
	base := registry.Host(v.record.Port)
	if r.Host != base {
		http.Error(w, "invalid host", http.StatusForbidden)
		return
	}
	if origin := r.Header.Get("Origin"); origin != "" && origin != "http://"+base {
		http.Error(w, "invalid origin", http.StatusForbidden)
		return
	}
	prefix := "/v/" + v.record.Token + "/"
	if !strings.HasPrefix(r.URL.Path, prefix) {
		http.NotFound(w, r)
		return
	}
	route := strings.TrimPrefix(r.URL.Path, prefix)
	if route == "api/stop" {
		if r.Method != http.MethodPost {
			http.Error(w, "POST required", http.StatusMethodNotAllowed)
			return
		}
		writeJSON(w, struct {
			Instance string `json:"instance"`
		}{v.record.Instance})
		// Let the control response reach the client before shutting connections.
		host.after(30*time.Millisecond, v.stop)
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.Error(w, "GET required", http.StatusMethodNotAllowed)
		return
	}
	switch route {
	case "api/info":
		writeJSON(w, v.record.Ready)
	case "api/tree":
		v.tree(w, r)
	case "api/search":
		v.search(w, r)
	case "api/file":
		v.file(w, r)
	case "api/raw":
		v.raw(w, r)
	case "api/events":
		v.events(w, r)
	case "syntax.css":
		v.syntaxCSS(w, r)
	case "", "index.html":
		serveEmbedded(w, r, "web/index.html")
	case "app.js", "file-history.js", "finder.js", "media.js", "sidebar-width.js", "start.js", "style.css", "favicon.svg",
		"fonts/SourceSerif4-Regular.ttf.woff2", "fonts/SourceSerif4-Bold.ttf.woff2",
		"fonts/SourceSerif4-It.ttf.woff2", "fonts/SourceSerif4-BoldIt.ttf.woff2",
		"fonts/SourceSans3VF-Upright.otf.woff2", "fonts/SourceCodePro-Regular.ttf.woff2",
		"fonts/STIXTwoMath-Regular.woff2":
		serveEmbedded(w, r, "web/"+route)
	default:
		if strings.HasPrefix(route, "vendor/") {
			v.vendor(w, r, strings.TrimPrefix(route, "vendor/"))
			return
		}
		http.NotFound(w, r)
	}
}

func writeJSON(w http.ResponseWriter, value interface{}) {
	w.Header().Set("Content-Type", "application/json")
	if err := json.NewEncoder(w).Encode(value); err != nil {
		host.stderr.Println("response write:", err)
	}
}

func serveEmbedded(w http.ResponseWriter, r *http.Request, name string) {
	data, err := frontend.ReadFile(name)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", host.mimeType(filepath.Ext(name)))
	if _, err := w.Write(data); err != nil {
		host.stderr.Println("frontend write:", err)
	}
}

func (v *viewer) vendor(w http.ResponseWriter, r *http.Request, name string) {
	const katexChunk = "chunks/mermaid.esm.min/katex-C5OPUE3Q.mjs"

	// Expose only the minified ESM graph. Other upstream builds embed old KaTeX.
	if name != "mermaid.esm.min.mjs" {
		const chunks = "chunks/mermaid.esm.min/"
		if !strings.HasPrefix(name, chunks) {
			http.NotFound(w, r)
			return
		}
		chunk := strings.TrimPrefix(name, chunks)
		if chunk != filepath.Base(chunk) || !strings.HasSuffix(chunk, ".mjs") || (strings.HasPrefix(chunk, "katex-") && name != katexChunk) {
			http.NotFound(w, r)
			return
		}
	}
	w.Header().Set("Content-Type", "text/javascript")
	serveEmbedded(w, r, "web/vendor/"+name)
}

type treeEntry struct {
	Name string `json:"name"`
	Path string `json:"path"`
	Kind string `json:"kind"`
	Size int64  `json:"size,omitempty"`
}

func (v *viewer) tree(w http.ResponseWriter, r *http.Request) {
	tree, err := v.browser().Tree(r.URL.Query().Get("path"))
	if err != nil {
		writeFailure(w, err)
		return
	}
	result := make([]treeEntry, len(tree.Entries))
	for i, entry := range tree.Entries {
		result[i] = treeEntry(entry)
	}
	writeJSON(w, struct {
		Path    string      `json:"path"`
		Entries []treeEntry `json:"entries"`
	}{tree.Path, result})
}

type fileResult struct {
	Path string `json:"path"`
	Name string `json:"name"`
	Kind string `json:"kind"`
	Size int64  `json:"size"`
	URL  string `json:"url"`
	HTML string `json:"html,omitempty"`
	Text string `json:"text,omitempty"`
}

var syntaxStylesheet = render.SyntaxCSS

func (v *viewer) file(w http.ResponseWriter, r *http.Request) {
	view, err := v.browser().File(r.URL.Query().Get("path"))
	if err != nil {
		writeFailure(w, err)
		return
	}
	writeJSON(w, fileResult(view))
}

func (v *viewer) syntaxCSS(w http.ResponseWriter, r *http.Request) {
	css, err := v.browser().SyntaxCSS()
	if err != nil {
		writeFailure(w, err)
		return
	}
	w.Header().Set("Content-Type", "text/css; charset=utf-8")
	if _, err := w.Write(css); err != nil {
		host.stderr.Println("syntax stylesheet write:", err)
	}
}

func (v *viewer) raw(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Security-Policy", "sandbox; default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'")
	file, err := v.browser().Raw(r.URL.Query().Get("path"))
	if err != nil {
		writeFailure(w, err)
		return
	}
	defer func() {
		if err := file.Content.Close(); err != nil {
			host.stderr.Println("raw close:", err)
		}
	}()
	typeName := host.mimeType(strings.ToLower(filepath.Ext(file.Path)))
	if typeName == "" {
		typeName = "application/octet-stream"
	}
	if strings.HasPrefix(typeName, "text/html") || strings.HasPrefix(typeName, "application/xhtml") {
		typeName = "text/plain; charset=utf-8"
	}
	w.Header().Set("Content-Type", typeName)
	if r.URL.Query().Get("download") == "1" {
		w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": file.Name}))
	}
	http.ServeContent(w, r, file.Name, file.Info.ModTime(), file.Content)
}
