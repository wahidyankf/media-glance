// Package httpapi is the inbound HTTP adapter: it serves one viewer session on its loopback port, checks the host,
// origin, token, and method of every request, and maps each route to a use case.
package httpapi

import (
	"encoding/json"
	"io/fs"
	"mime"
	"net/http"
	"path/filepath"
	"strings"
	"time"

	"github.com/wahidyankf/media-glance/internal/application"
	"github.com/wahidyankf/media-glance/internal/domain/registry"
)

// stopDelay lets the stop response reach the client before the session closes its connections.
const stopDelay = 30 * time.Millisecond

const (
	contentSecurityPolicy = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
		"img-src 'self' data: https: http:; font-src 'self'; connect-src 'self'; frame-src 'self'; media-src 'self'; " +
		"base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
	rawSecurityPolicy = "sandbox; default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'"
)

// Options are what a handler needs besides its session: the frontend files, a MIME lookup by extension, a clock for
// the stop delay, and the diagnostics log.
type Options struct {
	Assets   fs.FS
	MimeType func(extension string) string
	Clock    application.Clock
	Diag     application.Diagnostics
}

// Handler serves one session.
type Handler struct {
	session application.Session
	opts    Options
}

// NewHandler returns the handler of a session.
func NewHandler(session application.Session, opts Options) *Handler {
	return &Handler{session: session, opts: opts}
}

// ServeHTTP sets the security headers, refuses a foreign host or origin, a missing token, or a wrong method, and
// routes the request.
func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	header := w.Header()
	header.Set("X-Content-Type-Options", "nosniff")
	header.Set("Cache-Control", "no-store")
	header.Set("Referrer-Policy", "no-referrer")
	header.Set("Content-Security-Policy", contentSecurityPolicy)
	route, ok := h.authorize(w, r)
	if !ok {
		return
	}
	if route == "api/stop" {
		h.stop(w, r)
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.Error(w, "GET required", http.StatusMethodNotAllowed)
		return
	}
	h.route(w, r, route)
}

// authorize returns the route below the session's token prefix, or answers the request and returns false.
func (h *Handler) authorize(w http.ResponseWriter, r *http.Request) (string, bool) {
	record := h.session.Record
	base := registry.Host(record.Port)
	if r.Host != base {
		http.Error(w, "invalid host", http.StatusForbidden)
		return "", false
	}
	if origin := r.Header.Get("Origin"); origin != "" && origin != "http://"+base {
		http.Error(w, "invalid origin", http.StatusForbidden)
		return "", false
	}
	prefix := "/v/" + record.Token + "/"
	if !strings.HasPrefix(r.URL.Path, prefix) {
		http.NotFound(w, r)
		return "", false
	}
	return strings.TrimPrefix(r.URL.Path, prefix), true
}

func (h *Handler) stop(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "POST required", http.StatusMethodNotAllowed)
		return
	}
	h.writeJSON(w, stopResult{Instance: h.session.Record.Instance})
	h.opts.Clock.AfterFunc(stopDelay, h.session.Stop)
}

func (h *Handler) route(w http.ResponseWriter, r *http.Request, route string) {
	switch route {
	case "api/info":
		h.writeJSON(w, h.session.Record.Ready)
	case "api/tree":
		h.Tree(w, r)
	case "api/search":
		h.Search(w, r)
	case "api/file":
		h.File(w, r)
	case "api/raw":
		h.Raw(w, r)
	case "api/events":
		h.Events(w, r)
	case "syntax.css":
		h.SyntaxCSS(w, r)
	default:
		h.asset(w, r, route)
	}
}

// Tree answers with the listing of the folder named by the path parameter.
func (h *Handler) Tree(w http.ResponseWriter, r *http.Request) {
	tree, err := h.session.Browser.Tree(r.URL.Query().Get("path"))
	if err != nil {
		writeFailure(w, err)
		return
	}
	h.writeJSON(w, treeResult(tree))
}

// Search answers with the finder matches of the q parameter.
func (h *Handler) Search(w http.ResponseWriter, r *http.Request) {
	found, err := h.session.Browser.Search(r.Context(), r.URL.Query().Get("q"))
	if err != nil {
		writeFailure(w, err)
		return
	}
	h.writeJSON(w, searchResult(found))
}

// File answers with the preview of the file named by the path parameter.
func (h *Handler) File(w http.ResponseWriter, r *http.Request) {
	view, err := h.session.Browser.File(r.URL.Query().Get("path"))
	if err != nil {
		writeFailure(w, err)
		return
	}
	h.writeJSON(w, fileResult(view))
}

// SyntaxCSS answers with the syntax highlighting stylesheet.
func (h *Handler) SyntaxCSS(w http.ResponseWriter, _ *http.Request) {
	css, err := h.session.Browser.SyntaxCSS()
	if err != nil {
		writeFailure(w, err)
		return
	}
	w.Header().Set("Content-Type", "text/css; charset=utf-8")
	if _, err := w.Write(css); err != nil {
		h.opts.Diag.Report("syntax stylesheet write", err)
	}
}

// Raw answers with the content of the file named by the path parameter in a sandbox. HTML is served as plain text,
// and download=1 asks the browser to save the file.
func (h *Handler) Raw(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Security-Policy", rawSecurityPolicy)
	file, err := h.session.Browser.Raw(r.URL.Query().Get("path"))
	if err != nil {
		writeFailure(w, err)
		return
	}
	defer func() {
		if err := file.Content.Close(); err != nil {
			h.opts.Diag.Report("raw close", err)
		}
	}()
	w.Header().Set("Content-Type", rawType(h.opts.MimeType(strings.ToLower(filepath.Ext(file.Path)))))
	if r.URL.Query().Get("download") == "1" {
		w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": file.Name}))
	}
	http.ServeContent(w, r, file.Name, file.Info.ModTime(), file.Content)
}

// rawType returns the content type a raw file is served as: unknown types as bytes and markup as plain text.
func rawType(typeName string) string {
	if typeName == "" {
		return "application/octet-stream"
	}
	if strings.HasPrefix(typeName, "text/html") || strings.HasPrefix(typeName, "application/xhtml") {
		return "text/plain; charset=utf-8"
	}
	return typeName
}

func (h *Handler) writeJSON(w http.ResponseWriter, value any) {
	w.Header().Set("Content-Type", "application/json")
	if err := json.NewEncoder(w).Encode(value); err != nil {
		h.opts.Diag.Report("response write", err)
	}
}
