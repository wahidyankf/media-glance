package main

import (
	"net/http"

	"github.com/wahidyankf/media-glance/internal/adapters/in/httpapi"
	"github.com/wahidyankf/media-glance/internal/adapters/out/render"
	"github.com/wahidyankf/media-glance/internal/application"
	"github.com/wahidyankf/media-glance/web"
)

type viewer struct {
	root    string
	files   workspaceFiles
	record  registryRecord
	stop    func()
	session *application.Session
}

type (
	treeEntry   = httpapi.TreeEntry
	searchEntry = httpapi.SearchEntry
	fileResult  = httpapi.FileResult
)

// browser returns the session's browser, or one over the viewer's workspace and the host's ports.
func (v *viewer) browser() *application.Browser {
	if v.session != nil {
		return v.session.Browser
	}
	return application.NewBrowser(v.root, v.files, browseDeps())
}

// handler returns the HTTP adapter over the viewer's session.
func (v *viewer) handler() *httpapi.Handler {
	if v.session != nil {
		return httpapi.NewHandler(*v.session, handlerOptions())
	}
	return httpapi.NewHandler(application.Session{
		Record: v.record, Browser: v.browser(), Watcher: v.watcher(), Stop: v.stop,
	}, handlerOptions())
}

func handlerOptions() httpapi.Options {
	return httpapi.Options{Assets: web.Assets(), MimeType: host.mimeType, Clock: hostClock{}, Diag: hostDiag{}}
}

func (v *viewer) ServeHTTP(w http.ResponseWriter, r *http.Request) { v.handler().ServeHTTP(w, r) }

func (v *viewer) events(w http.ResponseWriter, r *http.Request)    { v.handler().Events(w, r) }
func (v *viewer) syntaxCSS(w http.ResponseWriter, r *http.Request) { v.handler().SyntaxCSS(w, r) }

var syntaxStylesheet = render.SyntaxCSS
