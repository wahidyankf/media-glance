// Package cli is the inbound command line adapter: it parses the serve, list, stop, and version commands, runs the
// matching use case, and prints one JSON line on success or one "media viewer:" line on failure.
package cli

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"path/filepath"

	"github.com/wahidyankf/media-glance/internal/application"
	"github.com/wahidyankf/media-glance/internal/domain/registry"
)

// The usage errors of the command line.
var (
	ErrUsage          = errors.New("usage: media-glance serve|list|stop|version")
	ErrVersionFlag    = errors.New("version requires --json")
	ErrStateDir       = errors.New("state-dir must be absolute; unexpected positional arguments are forbidden")
	ErrInstance       = errors.New("instance must be a valid server identity")
	ErrServeArguments = errors.New("serve requires absolute root and a positive owner-pid")
	errUnknownCommand = errors.New("unknown command")
)

// App is the command line over its use cases and standard streams.
type App struct {
	Version  string
	Sessions *application.Sessions
	Registry *application.Registry
	Stdin    io.ReadCloser
	Stdout   io.Writer
	Stderr   *log.Logger
}

// Run runs the command in args, prints a failure on the error log, and returns the process exit status.
func (a *App) Run(ctx context.Context, args []string) int {
	if err := a.Execute(ctx, args); err != nil {
		a.Stderr.Println("media viewer:", err)
		return 1
	}
	return 0
}

type commandFlags struct {
	state, root, initial, instance string
	owner                          int
}

// Execute runs the command in args and returns its failure.
func (a *App) Execute(ctx context.Context, args []string) error {
	if len(args) == 0 {
		return ErrUsage
	}
	if args[0] == "version" {
		if len(args) != 2 || args[1] != "--json" {
			return ErrVersionFlag
		}
		return a.write(struct {
			Version  string `json:"version"`
			Protocol int    `json:"protocol"`
		}{a.Version, registry.Protocol})
	}
	parsed, err := a.parse(args)
	if err != nil {
		return err
	}
	switch args[0] {
	case "list":
		return a.list(ctx, parsed)
	case "stop":
		return a.stop(ctx, parsed)
	case "serve":
		return a.serve(ctx, parsed)
	default:
		return fmt.Errorf("%w %q", errUnknownCommand, args[0])
	}
}

func (a *App) parse(args []string) (commandFlags, error) {
	var parsed commandFlags
	flags := flag.NewFlagSet(args[0], flag.ContinueOnError)
	flags.SetOutput(a.Stderr.Writer())
	flags.StringVar(&parsed.state, "state-dir", "", "private registry directory")
	flags.StringVar(&parsed.root, "root", "", "absolute workspace directory")
	flags.IntVar(&parsed.owner, "owner-pid", 0, "owning Neovim process")
	flags.StringVar(&parsed.initial, "initial-file", "", "initial absolute file or empty")
	flags.StringVar(&parsed.instance, "instance", "", "server identity to stop")
	if err := flags.Parse(args[1:]); err != nil {
		return parsed, err //nolint:wrapcheck // the flag error text is part of the command line output
	}
	if flags.NArg() != 0 || !filepath.IsAbs(parsed.state) {
		return parsed, ErrStateDir
	}
	return parsed, nil
}

func (a *App) list(ctx context.Context, parsed commandFlags) error {
	servers, err := a.Registry.List(ctx, parsed.state)
	if err != nil {
		return err
	}
	return a.write(struct {
		Type    string           `json:"type"`
		Version int              `json:"version"`
		Servers []registry.Ready `json:"servers"`
	}{"list", registry.Protocol, servers})
}

func (a *App) stop(ctx context.Context, parsed commandFlags) error {
	if !registry.ValidIdentity(parsed.instance) {
		return ErrInstance
	}
	if err := a.Registry.Stop(ctx, parsed.state, parsed.instance); err != nil {
		return err
	}
	return a.write(struct {
		Type     string `json:"type"`
		Version  int    `json:"version"`
		Instance string `json:"instance"`
	}{"stopped", registry.Protocol, parsed.instance})
}

func (a *App) serve(ctx context.Context, parsed commandFlags) error {
	if !filepath.IsAbs(parsed.root) || parsed.owner < 1 {
		return ErrServeArguments
	}
	return a.Sessions.Serve(ctx, application.ServeCommand{
		State: parsed.state, Root: parsed.root, Owner: parsed.owner, Initial: parsed.initial, Input: a.Stdin,
		Ready: func(ready registry.Ready) error { return a.write(ready) },
	})
}

// write prints value as one JSON line.
func (a *App) write(value any) error {
	return json.NewEncoder(a.Stdout).Encode(value) //nolint:wrapcheck // a failed ready line is reported as it is
}
