package wiring

import (
	"crypto/rand"
	"log"
	"mime"
	"net"
	"net/http"
	"os"
	"path/filepath"

	"github.com/wahidyankf/media-glance/internal/adapters/in/httpapi"
	"github.com/wahidyankf/media-glance/internal/adapters/out/clock"
	"github.com/wahidyankf/media-glance/internal/adapters/out/fswatch"
	"github.com/wahidyankf/media-glance/internal/adapters/out/fsworkspace"
	"github.com/wahidyankf/media-glance/internal/adapters/out/ownerpipe"
	"github.com/wahidyankf/media-glance/internal/adapters/out/process"
	"github.com/wahidyankf/media-glance/internal/adapters/out/registryfs"
	"github.com/wahidyankf/media-glance/internal/adapters/out/render"
	"github.com/wahidyankf/media-glance/internal/adapters/out/viewerclient"
	"github.com/wahidyankf/media-glance/internal/application"
)

// System returns the real calls and standard streams of the running process.
func System() Host {
	clocks, processes, pipes := clock.System(), process.System(), ownerpipe.System()
	paths, files := fsworkspace.SystemPaths(), registryfs.System()
	opener := fsworkspace.NewOpener(fsworkspace.System())
	return Host{
		Args: os.Args[1:], Stdin: os.Stdin, Stdout: os.Stdout, Stderr: log.New(os.Stderr, "", 0),
		OpenRoot: func(root string) (application.Workspace, error) { return opener.Open(root) },
		Markdown: render.Markdown, StyleSheet: render.SyntaxCSS, Server: func(handler http.Handler) httpapi.Lifecycle { return httpapi.NewServer(handler) }, Listen: net.Listen,
		Subscription: fswatch.New(fswatch.System()).Subscribe, MimeType: mime.TypeByExtension,
		Request: viewerclient.System().Request,
		Eval:    paths.EvalSymlinks, Rel: filepath.Rel, Stat: paths.Stat, Lstat: paths.Lstat, Readlink: paths.Readlink,
		SameFile: paths.SameFile, ReadFile: files.ReadFile, ReadDir: files.ReadDir, Mkdir: files.MkdirAll,
		Chmod: files.Chmod, Remove: files.Remove, Link: files.Link, Temp: func(dir, pattern string) (TempFile, error) {
			return os.CreateTemp(dir, pattern)
		},
		Random: rand.Read, Now: clocks.Now, NewTimer: clock.New(clocks).NewTimer, Ticker: clocks.NewTicker,
		After: clocks.AfterFunc, PID: processes.PID, Kill: processes.Kill, Notify: processes.Notify,
		Dup: pipes.Dup, Nonblock: pipes.SetNonblock, CloseFD: pipes.CloseFD, CloseExec: pipes.CloseOnExec,
		CloseFile: pipes.CloseFile, NewFile: pipes.NewFile,
	}
}
