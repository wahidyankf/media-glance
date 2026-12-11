package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"path/filepath"

	"github.com/wahidyankf/media-glance/internal/adapters/out/ownerpipe"
	"github.com/wahidyankf/media-glance/internal/application"
	"github.com/wahidyankf/media-glance/internal/domain/registry"
)

func main() {
	if err := run(host.args, host.stdin, host.stdout); err != nil {
		host.stderr.Println("media viewer:", err)
		host.exit(1)
	}
}

var version = "v0.6.0"

func run(args []string, input io.ReadCloser, output io.Writer) error {
	if len(args) == 0 {
		return fmt.Errorf("usage: media-glance serve|list|stop|version")
	}
	if args[0] == "version" {
		if len(args) != 2 || args[1] != "--json" {
			return fmt.Errorf("version requires --json")
		}
		return json.NewEncoder(output).Encode(struct {
			Version  string `json:"version"`
			Protocol int    `json:"protocol"`
		}{version, 1})
	}
	flags := flag.NewFlagSet(args[0], flag.ContinueOnError)
	flags.SetOutput(host.stderr.Writer())
	state := flags.String("state-dir", "", "private registry directory")
	root := flags.String("root", "", "absolute workspace directory")
	owner := flags.Int("owner-pid", 0, "owning Neovim process")
	initial := flags.String("initial-file", "", "initial absolute file or empty")
	instance := flags.String("instance", "", "server identity to stop")
	if err := flags.Parse(args[1:]); err != nil {
		return err
	}
	if flags.NArg() != 0 || !filepath.IsAbs(*state) {
		return fmt.Errorf("state-dir must be absolute; unexpected positional arguments are forbidden")
	}
	switch args[0] {
	case "list":
		servers, err := listServers(context.Background(), *state)
		if err != nil {
			return err
		}
		return json.NewEncoder(output).Encode(struct {
			Type    string        `json:"type"`
			Version int           `json:"version"`
			Servers []readyRecord `json:"servers"`
		}{"list", 1, servers})
	case "stop":
		if !registry.ValidIdentity(*instance) {
			return fmt.Errorf("instance must be a valid server identity")
		}
		if err := stopServer(context.Background(), *state, *instance); err != nil {
			return err
		}
		return json.NewEncoder(output).Encode(struct {
			Type     string `json:"type"`
			Version  int    `json:"version"`
			Instance string `json:"instance"`
		}{"stopped", 1, *instance})
	case "serve":
		if !filepath.IsAbs(*root) || *owner < 1 {
			return fmt.Errorf("serve requires absolute root and a positive owner-pid")
		}
		return sessions().Serve(context.Background(), application.ServeCommand{
			State: *state, Root: *root, Owner: *owner, Initial: *initial, Input: input, Ready: readyWriter(output),
		})
	default:
		return fmt.Errorf("unknown command %q", args[0])
	}
}

func listenPort() (net.Listener, int, error) {
	for port := 57300; port <= 57399; port++ {
		listener, err := host.listen("tcp4", fmt.Sprintf("127.0.0.1:%d", port))
		if err == nil {
			return listener, port, nil
		}
		if !isPortOccupied(err) {
			return nil, 0, fmt.Errorf("bind media viewer: %w", err)
		}
	}
	return nil, 0, fmt.Errorf("all media viewer ports 57300–57399 are occupied")
}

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
	listener, port, err := listenPort()
	if err != nil {
		return nil, err
	}
	return &application.Endpoint{
		Port: port,
		Bind: func(session application.Session) *application.Server {
			app := &viewer{root: session.Browser.Root(), record: session.Record, stop: session.Stop, session: &session}
			server := host.server(app)
			return &application.Server{
				Serve: func() error {
					if err := server.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
						return err
					}
					return nil
				},
				Close: server.Close,
			}
		},
		Close: func() error {
			if err := listener.Close(); err != nil && !errors.Is(err, net.ErrClosed) {
				return err
			}
			return nil
		},
	}, nil
}

func interruptibleInput(input io.ReadCloser) (io.ReadCloser, error) {
	return ownerpipe.New(ownerpipe.Ops{
		Dup: host.dup, CloseOnExec: host.closeExec, SetNonblock: host.nonblock, CloseFD: host.closeFD,
		NewFile: host.newFile, CloseFile: host.closeFile,
	}).Interruptible(input)
}
