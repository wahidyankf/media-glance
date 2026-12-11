package main

import (
	"context"
	"encoding/json"
	"io"
	"net"

	"github.com/wahidyankf/media-glance/internal/adapters/in/cli"
	"github.com/wahidyankf/media-glance/internal/adapters/in/httpapi"
	"github.com/wahidyankf/media-glance/internal/adapters/out/ownerpipe"
	"github.com/wahidyankf/media-glance/internal/application"
	"github.com/wahidyankf/media-glance/internal/domain/registry"
)

func main() {
	if code := app(host.stdin, host.stdout).Run(context.Background(), host.args); code != 0 {
		host.exit(code)
	}
}

var version = "v0.6.0"

func app(input io.ReadCloser, output io.Writer) *cli.App {
	return &cli.App{
		Version: version, Sessions: sessions(), Registry: registryAdmin(), Stdin: input, Stdout: output, Stderr: host.stderr,
	}
}

func run(args []string, input io.ReadCloser, output io.Writer) error {
	return app(input, output).Execute(context.Background(), args)
}

func listenPort() (net.Listener, int, error) { return httpapi.ListenPort(host.listen) }

func serve(ctx context.Context, root, state, initial string, owner int, input io.ReadCloser, output io.Writer) error {
	return sessions().Run(ctx, application.RunCommand{
		State: state, Root: root, Owner: owner, Selected: initial, Input: input, Ready: readyWriter(output),
	})
}

// readyWriter writes the ready record as one JSON line.
func readyWriter(output io.Writer) func(registry.Ready) error {
	return func(ready registry.Ready) error { return json.NewEncoder(output).Encode(ready) }
}

func sessions() *application.Sessions {
	return application.NewSessions(application.SessionDeps{
		Paths: hostPaths{}, Processes: hostProcesses{}, OwnerPipe: interruptibleInput, Listen: listenEndpoint,
		Entropy: entropy{}, Clock: hostClock{}, Workspaces: openWorkspaceFiles, Registry: registryAdmin(),
		Render: hostRender{}, Subscribe: newSubscription, Diag: hostDiag{},
	})
}

func openWorkspaceFiles(root string) (application.Workspace, error) { return host.openRoot(root) }

// listenEndpoint binds the first free viewer port and serves each session through the host's HTTP server.
func listenEndpoint() (*application.Endpoint, error) {
	return httpapi.Listen(httpapi.ListenOps{Listen: host.listen, Server: host.server}, handlerOptions())
}

func interruptibleInput(input io.ReadCloser) (io.ReadCloser, error) {
	return ownerpipe.New(ownerpipe.Ops{
		Dup: host.dup, CloseOnExec: host.closeExec, SetNonblock: host.nonblock, CloseFD: host.closeFD,
		NewFile: host.newFile, CloseFile: host.closeFile,
	}).Interruptible(input)
}
